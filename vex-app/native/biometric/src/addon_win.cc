// Windows Hello unlock, the Windows half of `vex_biometric.node`.
//
// THE MODEL (the supported KeyCredentialManager path, the same construction
// KeePassXC and Bitwarden ship): a Windows Hello key credential is a key pair
// in the user's Hello container, TPM-backed where the machine has a TPM, whose
// private key Windows uses only after Hello has verified the person (face,
// finger or the Hello PIN). The private key never leaves that container.
//
//   enroll: create the credential (Hello asks), sign a random 32-byte
//           challenge with it (Hello asks), derive an AES-256 key as
//           SHA-256("vex-biometric-v1" || signature), encrypt the secret with
//           AES-256-GCM. The record is VXB1 | challenge | nonce | tag |
//           ciphertext, wrapped once more with DPAPI for this Windows user.
//   unseal: unwrap with DPAPI, sign the same challenge (Hello asks), derive
//           the same key (RSA PKCS#1 v1.5 signatures are deterministic),
//           decrypt and check the tag.
//
// The record is useless without a signature only the Hello key can make, and
// Windows makes it only after Hello has verified the person. It is returned
// to the caller to keep; nothing here writes a file or logs.
//
// Every Hello call runs on a libuv worker thread (MTA), never the main
// thread. A small watcher brings the Hello window to the front, because a
// desktop app's request otherwise can open behind the app's own window.

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <bcrypt.h>
#include <wincrypt.h>

#include <node_api.h>

#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <winrt/Windows.Storage.Streams.h>

#include <atomic>
#include <chrono>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

#ifndef NT_SUCCESS
#define NT_SUCCESS(status) (((NTSTATUS)(status)) >= 0)
#endif
#ifndef STATUS_AUTH_TAG_MISMATCH
#define STATUS_AUTH_TAG_MISMATCH ((NTSTATUS)0xC000A002L)
#endif

namespace {

using winrt::Windows::Security::Credentials::KeyCredential;
using winrt::Windows::Security::Credentials::KeyCredentialCreationOption;
using winrt::Windows::Security::Credentials::KeyCredentialManager;
using winrt::Windows::Security::Credentials::KeyCredentialStatus;
using winrt::Windows::Security::Cryptography::CryptographicBuffer;

const wchar_t* kCredentialName = L"ai.projectvex.app.vault-unlock";
const char kMagic[4] = {'V', 'X', 'B', '1'};
const char kKdfLabel[] = "vex-biometric-v1";
const char kDpapiEntropy[] = "ai.projectvex.app.vault-unlock";
constexpr size_t kChallengeBytes = 32;
constexpr size_t kNonceBytes = 12;
constexpr size_t kTagBytes = 16;
constexpr size_t kHeaderBytes = sizeof(kMagic) + kChallengeBytes + kNonceBytes + kTagBytes;

void Wipe(std::vector<uint8_t>& bytes) {
  if (!bytes.empty()) SecureZeroMemory(bytes.data(), bytes.size());
}

void WipeChars(std::vector<char>& bytes) {
  if (!bytes.empty()) SecureZeroMemory(bytes.data(), bytes.size());
}

napi_value MakeCodedError(napi_env env, const char* code, const char* message) {
  napi_value codeValue;
  napi_value messageValue;
  napi_value error;
  napi_create_string_utf8(env, code, NAPI_AUTO_LENGTH, &codeValue);
  napi_create_string_utf8(env, message, NAPI_AUTO_LENGTH, &messageValue);
  napi_create_error(env, codeValue, messageValue, &error);
  return error;
}

bool ReadUtf8(napi_env env, napi_value value, std::vector<char>* out) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_string) return false;
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return false;
  out->assign(length + 1, '\0');
  size_t copied = 0;
  if (napi_get_value_string_utf8(env, value, out->data(), out->size(), &copied) != napi_ok) {
    WipeChars(*out);
    return false;
  }
  out->resize(copied);
  return true;
}

// ── Hello window focus ─────────────────────────────────────────────────────

class HelloFocus {
 public:
  HelloFocus() : stop_(false), thread_([this] { Run(); }) {}
  ~HelloFocus() {
    stop_.store(true);
    if (thread_.joinable()) thread_.join();
  }
  HelloFocus(const HelloFocus&) = delete;
  HelloFocus& operator=(const HelloFocus&) = delete;

 private:
  void Run() {
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!stop_.load() && std::chrono::steady_clock::now() < deadline) {
      HWND hello = FindWindowW(L"Credential Dialog Xaml Host", nullptr);
      if (hello != nullptr) {
        SetForegroundWindow(hello);
        return;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
  }
  std::atomic<bool> stop_;
  std::thread thread_;
};

// ── crypto helpers (CNG) ───────────────────────────────────────────────────

bool Random(uint8_t* out, size_t length) {
  return NT_SUCCESS(BCryptGenRandom(nullptr, out, static_cast<ULONG>(length), BCRYPT_USE_SYSTEM_PREFERRED_RNG));
}

bool DeriveKey(const std::vector<uint8_t>& signature, uint8_t out[32]) {
  // The classic CNG hash calls: BCryptHash and the pseudo-handles need a
  // Windows 10 target define the addon build does not set.
  BCRYPT_ALG_HANDLE alg = nullptr;
  BCRYPT_HASH_HANDLE hash = nullptr;
  NTSTATUS status = BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA256_ALGORITHM, nullptr, 0);
  if (NT_SUCCESS(status)) status = BCryptCreateHash(alg, &hash, nullptr, 0, nullptr, 0, 0);
  if (NT_SUCCESS(status)) {
    status = BCryptHashData(hash, reinterpret_cast<PUCHAR>(const_cast<char*>(kKdfLabel)),
                            static_cast<ULONG>(sizeof(kKdfLabel) - 1), 0);
  }
  if (NT_SUCCESS(status)) {
    status = BCryptHashData(hash, const_cast<PUCHAR>(signature.data()), static_cast<ULONG>(signature.size()), 0);
  }
  if (NT_SUCCESS(status)) status = BCryptFinishHash(hash, out, 32, 0);
  if (hash != nullptr) BCryptDestroyHash(hash);
  if (alg != nullptr) BCryptCloseAlgorithmProvider(alg, 0);
  return NT_SUCCESS(status);
}

// AES-256-GCM. `encrypt` true: `in` is plaintext, fills `out` and `tag`.
// `encrypt` false: `in` is ciphertext, `tag` is checked, fills `out`.
NTSTATUS AesGcm(bool encrypt, const uint8_t key[32], const uint8_t* nonce, uint8_t* tag,
                const std::vector<uint8_t>& in, std::vector<uint8_t>* out) {
  BCRYPT_ALG_HANDLE alg = nullptr;
  BCRYPT_KEY_HANDLE handle = nullptr;
  NTSTATUS status = BCryptOpenAlgorithmProvider(&alg, BCRYPT_AES_ALGORITHM, nullptr, 0);
  if (NT_SUCCESS(status)) {
    status = BCryptSetProperty(alg, BCRYPT_CHAINING_MODE, reinterpret_cast<PUCHAR>(const_cast<wchar_t*>(BCRYPT_CHAIN_MODE_GCM)),
                               static_cast<ULONG>(sizeof(BCRYPT_CHAIN_MODE_GCM)), 0);
  }
  if (NT_SUCCESS(status)) {
    status = BCryptGenerateSymmetricKey(alg, &handle, nullptr, 0, const_cast<PUCHAR>(key), 32, 0);
  }
  if (NT_SUCCESS(status)) {
    BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO info;
    BCRYPT_INIT_AUTH_MODE_INFO(info);
    info.pbNonce = const_cast<PUCHAR>(nonce);
    info.cbNonce = static_cast<ULONG>(kNonceBytes);
    info.pbTag = tag;
    info.cbTag = static_cast<ULONG>(kTagBytes);
    out->assign(in.size(), 0);
    ULONG written = 0;
    if (encrypt) {
      status = BCryptEncrypt(handle, const_cast<PUCHAR>(in.data()), static_cast<ULONG>(in.size()), &info, nullptr, 0,
                             out->data(), static_cast<ULONG>(out->size()), &written, 0);
    } else {
      status = BCryptDecrypt(handle, const_cast<PUCHAR>(in.data()), static_cast<ULONG>(in.size()), &info, nullptr, 0,
                             out->data(), static_cast<ULONG>(out->size()), &written, 0);
    }
    if (NT_SUCCESS(status)) out->resize(written);
  }
  if (handle != nullptr) BCryptDestroyKey(handle);
  if (alg != nullptr) BCryptCloseAlgorithmProvider(alg, 0);
  return status;
}

bool DpapiProtect(const std::vector<uint8_t>& in, std::vector<uint8_t>* out) {
  DATA_BLOB input{static_cast<DWORD>(in.size()), const_cast<BYTE*>(in.data())};
  DATA_BLOB entropy{static_cast<DWORD>(sizeof(kDpapiEntropy) - 1),
                    reinterpret_cast<BYTE*>(const_cast<char*>(kDpapiEntropy))};
  DATA_BLOB output{0, nullptr};
  if (!CryptProtectData(&input, nullptr, &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)) return false;
  out->assign(output.pbData, output.pbData + output.cbData);
  LocalFree(output.pbData);
  return true;
}

bool DpapiUnprotect(const std::vector<uint8_t>& in, std::vector<uint8_t>* out) {
  DATA_BLOB input{static_cast<DWORD>(in.size()), const_cast<BYTE*>(in.data())};
  DATA_BLOB entropy{static_cast<DWORD>(sizeof(kDpapiEntropy) - 1),
                    reinterpret_cast<BYTE*>(const_cast<char*>(kDpapiEntropy))};
  DATA_BLOB output{0, nullptr};
  if (!CryptUnprotectData(&input, nullptr, &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)) return false;
  out->assign(output.pbData, output.pbData + output.cbData);
  SecureZeroMemory(output.pbData, output.cbData);
  LocalFree(output.pbData);
  return true;
}

// ── Hello calls ────────────────────────────────────────────────────────────

void EnsureApartment() {
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
  } catch (const winrt::hresult_error&) {
    // Already initialised on this worker thread: that is fine.
  }
}

const char* CodeForStatus(KeyCredentialStatus status) {
  switch (status) {
    case KeyCredentialStatus::UserCanceled:
    case KeyCredentialStatus::UserPrefersPassword:
      return "cancelled";
    case KeyCredentialStatus::NotFound:
      return "invalidated";
    case KeyCredentialStatus::SecurityDeviceLocked:
      return "lockout";
    default:
      return "error";
  }
}

// Sign `challenge` with the Hello credential. Returns null on success.
const char* Sign(const KeyCredential& credential, const std::vector<uint8_t>& challenge, std::vector<uint8_t>* signature) {
  auto buffer = CryptographicBuffer::CreateFromByteArray(winrt::array_view<uint8_t const>(challenge.data(), challenge.data() + challenge.size()));
  HelloFocus focus;
  auto result = credential.RequestSignAsync(buffer).get();
  if (result.Status() != KeyCredentialStatus::Success) return CodeForStatus(result.Status());
  winrt::com_array<uint8_t> bytes;
  CryptographicBuffer::CopyToByteArray(result.Result(), bytes);
  signature->assign(bytes.begin(), bytes.end());
  return signature->empty() ? "error" : nullptr;
}

// ── async plumbing ─────────────────────────────────────────────────────────

enum class Op { Status, Enroll, Unseal, Remove };

struct Work {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  Op op = Op::Status;
  std::vector<uint8_t> input;   // the secret (enroll) or the record (unseal)
  std::vector<uint8_t> output;  // the record (enroll) or the secret (unseal)
  bool available = false;
  const char* reason = nullptr;
  const char* code = nullptr;  // null on success
};

void DoStatus(Work* work) {
  if (KeyCredentialManager::IsSupportedAsync().get()) {
    work->available = true;
  } else {
    work->reason = "no_biometry";
  }
}

void DoEnroll(Work* work) {
  auto created = [] {
    HelloFocus focus;
    return KeyCredentialManager::RequestCreateAsync(kCredentialName, KeyCredentialCreationOption::ReplaceExisting).get();
  }();
  if (created.Status() != KeyCredentialStatus::Success) {
    work->code = CodeForStatus(created.Status());
    return;
  }
  std::vector<uint8_t> challenge(kChallengeBytes);
  std::vector<uint8_t> nonce(kNonceBytes);
  if (!Random(challenge.data(), challenge.size()) || !Random(nonce.data(), nonce.size())) {
    work->code = "error";
    return;
  }
  std::vector<uint8_t> signature;
  work->code = Sign(created.Credential(), challenge, &signature);
  if (work->code != nullptr) return;
  uint8_t key[32];
  if (!DeriveKey(signature, key)) {
    Wipe(signature);
    work->code = "error";
    return;
  }
  Wipe(signature);
  uint8_t tag[kTagBytes];
  std::vector<uint8_t> ciphertext;
  const NTSTATUS status = AesGcm(true, key, nonce.data(), tag, work->input, &ciphertext);
  SecureZeroMemory(key, sizeof(key));
  Wipe(work->input);
  if (!NT_SUCCESS(status)) {
    work->code = "error";
    return;
  }
  std::vector<uint8_t> record;
  record.insert(record.end(), kMagic, kMagic + sizeof(kMagic));
  record.insert(record.end(), challenge.begin(), challenge.end());
  record.insert(record.end(), nonce.begin(), nonce.end());
  record.insert(record.end(), tag, tag + kTagBytes);
  record.insert(record.end(), ciphertext.begin(), ciphertext.end());
  if (!DpapiProtect(record, &work->output)) work->code = "error";
}

void DoUnseal(Work* work) {
  std::vector<uint8_t> record;
  if (!DpapiUnprotect(work->input, &record) || record.size() <= kHeaderBytes ||
      std::memcmp(record.data(), kMagic, sizeof(kMagic)) != 0) {
    work->code = "invalidated";
    return;
  }
  const uint8_t* cursor = record.data() + sizeof(kMagic);
  std::vector<uint8_t> challenge(cursor, cursor + kChallengeBytes);
  cursor += kChallengeBytes;
  const uint8_t* nonce = cursor;
  cursor += kNonceBytes;
  uint8_t tag[kTagBytes];
  std::memcpy(tag, cursor, kTagBytes);
  cursor += kTagBytes;
  // Both ends const: the range constructor deduces one iterator type.
  const uint8_t* const end = record.data() + record.size();
  std::vector<uint8_t> ciphertext(cursor, end);

  auto opened = KeyCredentialManager::OpenAsync(kCredentialName).get();
  if (opened.Status() != KeyCredentialStatus::Success) {
    work->code = CodeForStatus(opened.Status());
    return;
  }
  std::vector<uint8_t> signature;
  work->code = Sign(opened.Credential(), challenge, &signature);
  if (work->code != nullptr) return;
  uint8_t key[32];
  if (!DeriveKey(signature, key)) {
    Wipe(signature);
    work->code = "error";
    return;
  }
  Wipe(signature);
  const NTSTATUS status = AesGcm(false, key, nonce, tag, ciphertext, &work->output);
  SecureZeroMemory(key, sizeof(key));
  Wipe(record);
  if (status == STATUS_AUTH_TAG_MISMATCH) {
    // The credential was replaced since enrolment: a different key signed.
    Wipe(work->output);
    work->code = "invalidated";
  } else if (!NT_SUCCESS(status) || work->output.empty()) {
    Wipe(work->output);
    work->code = "error";
  }
}

void DoRemove(Work*) {
  try {
    KeyCredentialManager::DeleteAsync(kCredentialName).get();
  } catch (const winrt::hresult_error&) {
    // Nothing to delete is the outcome the caller wants.
  }
}

void Execute(napi_env, void* data) {
  Work* work = static_cast<Work*>(data);
  try {
    EnsureApartment();
    switch (work->op) {
      case Op::Status:
        DoStatus(work);
        break;
      case Op::Enroll:
        DoEnroll(work);
        break;
      case Op::Unseal:
        DoUnseal(work);
        break;
      case Op::Remove:
        DoRemove(work);
        break;
    }
  } catch (const winrt::hresult_error&) {
    if (work->op == Op::Status) {
      work->available = false;
      work->reason = "error";
    } else {
      work->code = "error";
    }
  } catch (...) {
    if (work->op == Op::Status) {
      work->available = false;
      work->reason = "error";
    } else {
      work->code = "error";
    }
  }
  if (work->op == Op::Enroll) Wipe(work->input);
}

void Complete(napi_env env, napi_status status, void* data) {
  Work* work = static_cast<Work*>(data);
  if (status != napi_ok && work->code == nullptr && work->op != Op::Status) work->code = "error";
  if (work->code != nullptr) {
    napi_reject_deferred(env, work->deferred, MakeCodedError(env, work->code, "windows hello failed"));
  } else {
    napi_value value = nullptr;
    switch (work->op) {
      case Op::Status: {
        napi_create_object(env, &value);
        napi_value v;
        napi_get_boolean(env, work->available, &v);
        napi_set_named_property(env, value, "available", v);
        if (work->reason != nullptr) {
          napi_create_string_utf8(env, work->reason, NAPI_AUTO_LENGTH, &v);
        } else {
          napi_get_null(env, &v);
        }
        napi_set_named_property(env, value, "reason", v);
        napi_create_string_utf8(env, "windows_hello", NAPI_AUTO_LENGTH, &v);
        napi_set_named_property(env, value, "kind", v);
        napi_get_null(env, &v);
        napi_set_named_property(env, value, "stateHash", v);
        break;
      }
      case Op::Enroll: {
        void* bytes = nullptr;
        napi_create_buffer_copy(env, work->output.size(), work->output.data(), &bytes, &value);
        break;
      }
      case Op::Unseal:
        napi_create_string_utf8(env, reinterpret_cast<const char*>(work->output.data()), work->output.size(), &value);
        break;
      case Op::Remove:
        napi_get_undefined(env, &value);
        break;
    }
    napi_resolve_deferred(env, work->deferred, value);
  }
  Wipe(work->output);
  Wipe(work->input);
  napi_delete_async_work(env, work->work);
  delete work;
}

napi_value Queue(napi_env env, Work* work) {
  napi_value promise;
  napi_create_promise(env, &work->deferred, &promise);
  napi_value name;
  napi_create_string_utf8(env, "vex_biometric_hello", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, Execute, Complete, work, &work->work);
  napi_queue_async_work(env, work->work);
  return promise;
}

napi_value Rejected(napi_env env, const char* code, const char* message) {
  napi_value promise;
  napi_deferred deferred;
  napi_create_promise(env, &deferred, &promise);
  napi_reject_deferred(env, deferred, MakeCodedError(env, code, message));
  return promise;
}

// status(): Promise<{ available, reason, kind, stateHash }>. Never prompts.
napi_value Status(napi_env env, napi_callback_info) {
  Work* work = new Work();
  work->op = Op::Status;
  return Queue(env, work);
}

// enroll(secret): Promise<Buffer>. Windows Hello asks (create, then sign).
napi_value Enroll(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::vector<char> secret;
  if (argc < 1 || !ReadUtf8(env, argv[0], &secret) || secret.empty()) {
    return Rejected(env, "invalid_argument", "enroll expects a non-empty string");
  }
  Work* work = new Work();
  work->op = Op::Enroll;
  work->input.assign(secret.begin(), secret.end());
  WipeChars(secret);
  return Queue(env, work);
}

// unseal(record: Buffer): Promise<string>. Windows Hello asks.
napi_value Unseal(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  bool isBuffer = false;
  if (argc < 1 || napi_is_buffer(env, argv[0], &isBuffer) != napi_ok || !isBuffer) {
    return Rejected(env, "invalid_argument", "unseal expects a Buffer");
  }
  void* data = nullptr;
  size_t length = 0;
  napi_get_buffer_info(env, argv[0], &data, &length);
  Work* work = new Work();
  work->op = Op::Unseal;
  const uint8_t* bytes = static_cast<const uint8_t*>(data);
  work->input.assign(bytes, bytes + length);
  return Queue(env, work);
}

// remove(): Promise<void>. Deletes the Hello credential. Never prompts.
napi_value Remove(napi_env env, napi_callback_info) {
  Work* work = new Work();
  work->op = Op::Remove;
  return Queue(env, work);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"status", nullptr, Status, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"enroll", nullptr, Enroll, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"unseal", nullptr, Unseal, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"remove", nullptr, Remove, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  napi_value platform;
  napi_create_string_utf8(env, "win32", NAPI_AUTO_LENGTH, &platform);
  napi_set_named_property(env, exports, "platform", platform);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
