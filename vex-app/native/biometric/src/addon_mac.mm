// Touch ID unlock, the macOS half of `vex_biometric.node`.
//
// THE MODEL. One Secure Enclave key per sealed secret, created NON-PERMANENT:
// it is never written to any keychain, so no keychain access group, no
// provisioning profile and no restricted entitlement is involved, and the same
// code runs in the unsigned dev build and in the signed release. The key's
// access control is `privateKeyUsage | biometryCurrentSet`, so the Secure
// Enclave refuses every private-key operation until LocalAuthentication has
// matched a finger that was enrolled when the key was made; adding or removing
// a finger invalidates the key for good.
//
// The secret is encrypted to the key's PUBLIC half with ECIES
// (kSecKeyAlgorithmECIESEncryptionCofactorVariableIVX963SHA256AESGCM), which
// needs no authentication, so sealing never prompts. Opening it is the ECIES
// decrypt, which needs the private key, which needs the touch.
//
// NOTHING IS PERSISTED. The key reference and the ciphertext live in a native
// `Sealed` object owned by the main process; when the process ends, the key is
// gone and the ciphertext with it. This is the approved restart policy (the
// password once after each launch) made structural rather than a flag.
//
// ONE TOUCH, ONE USE. The LocalAuthentication context is bound to the key when
// the key is made (`kSecUseAuthenticationContext` at creation, the public way
// to give a non-permanent key its prompt wording). An evaluated context would
// let later operations through without a new touch, so a successful unseal
// CONSUMES the sealed object: the context is invalidated and the key released.
// The caller seals again from the password it just got back, under a fresh key
// and a fresh context, so every unlock needs its own touch.
//
// The plaintext crosses this boundary twice: in through `seal`, out through
// `unseal`. Native copies are wiped before they are released. Nothing here
// logs.

#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#include <CommonCrypto/CommonDigest.h>
#include <node_api.h>
#include <string.h>
#include <string>
#include <vector>

namespace {

const napi_type_tag kSealedTag = {0x5665785365616c65ULL, 0x6454696431763031ULL};

struct Sealed {
  SecKeyRef key = nullptr;         // retained; the Secure Enclave private key
  CFDataRef ciphertext = nullptr;  // retained; ECIES output
  CFTypeRef context = nullptr;     // retained LAContext bound to `key`
  bool busy = false;               // an unseal is in flight
};

void ReleaseSealed(Sealed* sealed) {
  if (sealed == nullptr) return;
  if (sealed->context != nullptr) {
    LAContext* context = (__bridge LAContext*)sealed->context;
    [context invalidate];
    CFRelease(sealed->context);
  }
  if (sealed->key != nullptr) CFRelease(sealed->key);
  if (sealed->ciphertext != nullptr) CFRelease(sealed->ciphertext);
  sealed->key = nullptr;
  sealed->ciphertext = nullptr;
  sealed->context = nullptr;
}

void FinalizeSealed(napi_env, void* data, void*) {
  Sealed* sealed = static_cast<Sealed*>(data);
  ReleaseSealed(sealed);
  delete sealed;
}

void Wipe(void* bytes, size_t length) {
  if (bytes != nullptr && length > 0) memset_s(bytes, length, 0, length);
}

napi_value ThrowCoded(napi_env env, const char* code, const char* message) {
  napi_throw_error(env, code, message);
  return nullptr;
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

void SetString(napi_env env, napi_value object, const char* key, const char* value) {
  napi_value v;
  if (value == nullptr) {
    napi_get_null(env, &v);
  } else {
    napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &v);
  }
  napi_set_named_property(env, object, key, v);
}

void SetBool(napi_env env, napi_value object, const char* key, bool value) {
  napi_value v;
  napi_get_boolean(env, value, &v);
  napi_set_named_property(env, object, key, v);
}

std::string HexSha256(NSData* data) {
  if (data == nil || data.length == 0) return std::string();
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.bytes, static_cast<CC_LONG>(data.length), digest);
  static const char* hex = "0123456789abcdef";
  std::string out;
  out.reserve(CC_SHA256_DIGEST_LENGTH * 2);
  for (unsigned char byte : digest) {
    out.push_back(hex[byte >> 4]);
    out.push_back(hex[byte & 0x0f]);
  }
  return out;
}

// The enrolled-finger state, as a digest. Opaque, not secret: it changes when
// a finger is added or removed, which is how the caller tells "fingerprints
// changed" apart from an ordinary failure without asking for a touch.
NSData* BiometryDomainState(LAContext* context) {
  if (@available(macOS 15.0, *)) {
    return context.domainState.biometry.stateHash;
  }
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  return context.evaluatedPolicyDomainState;
#pragma clang diagnostic pop
}

const char* ReasonForLAError(NSInteger code) {
  switch (code) {
    case LAErrorBiometryNotAvailable:
      return "no_biometry";
    case LAErrorBiometryNotEnrolled:
      return "not_enrolled";
    case LAErrorBiometryLockout:
      return "lockout";
    case LAErrorPasscodeNotSet:
      return "passcode_not_set";
    default:
      return "error";
  }
}

// status(): what this Mac can do right now. Never prompts.
napi_value Status(napi_env env, napi_callback_info) {
  napi_value result;
  napi_create_object(env, &result);
  SetString(env, result, "kind", "touch_id");
  @autoreleasepool {
    LAContext* context = [[LAContext alloc] init];
    NSError* error = nil;
    BOOL can = [context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&error];
    // biometryType is only meaningful after canEvaluatePolicy has run.
    BOOL touchId = context.biometryType == LABiometryTypeTouchID;
    std::string hash = HexSha256(BiometryDomainState(context));
    if (can && touchId) {
      SetBool(env, result, "available", true);
      SetString(env, result, "reason", nullptr);
    } else {
      SetBool(env, result, "available", false);
      if (can && !touchId) {
        SetString(env, result, "reason", "no_biometry");
      } else {
        SetString(env, result, "reason", ReasonForLAError(error != nil ? error.code : 0));
      }
    }
    SetString(env, result, "stateHash", hash.empty() ? nullptr : hash.c_str());
  }
  return result;
}

bool ReadUtf8(napi_env env, napi_value value, std::vector<char>* out) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return false;
  out->assign(length + 1, '\0');
  size_t copied = 0;
  if (napi_get_value_string_utf8(env, value, out->data(), out->size(), &copied) != napi_ok) {
    Wipe(out->data(), out->size());
    return false;
  }
  out->resize(copied);
  return true;
}

bool ReadInteractive(napi_env env, size_t argc, napi_value* argv) {
  // Optional third argument `{ interactive: false }`: the context may never
  // show UI, so an unseal fails at once with `not_interactive`. Used only by
  // the probe that proves the Secure Enclave refuses without a touch; it can
  // only make an unseal fail, never succeed.
  if (argc < 3) return true;
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, argv[2], &type) != napi_ok || type != napi_object) return true;
  napi_value value;
  if (napi_get_named_property(env, argv[2], "interactive", &value) != napi_ok) return true;
  bool interactive = true;
  if (napi_get_value_bool(env, value, &interactive) != napi_ok) return true;
  return interactive;
}

// seal(secret: string, reason: string, options?): Sealed. Never prompts.
napi_value Seal(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  napi_valuetype type = napi_undefined;
  if (argc < 2 || napi_typeof(env, argv[0], &type) != napi_ok || type != napi_string) {
    return ThrowCoded(env, "invalid_argument", "seal expects a string");
  }
  std::vector<char> reason;
  if (napi_typeof(env, argv[1], &type) != napi_ok || type != napi_string || !ReadUtf8(env, argv[1], &reason) ||
      reason.empty()) {
    return ThrowCoded(env, "invalid_argument", "seal expects a reason");
  }
  const bool interactive = ReadInteractive(env, argc, argv);
  std::vector<char> plain;
  if (!ReadUtf8(env, argv[0], &plain) || plain.empty()) {
    return ThrowCoded(env, "invalid_argument", "seal expects a non-empty string");
  }

  Sealed* sealed = new Sealed();
  const char* failure = nullptr;
  @autoreleasepool {
    CFErrorRef cfError = nullptr;
    SecAccessControlRef access = SecAccessControlCreateWithFlags(
        kCFAllocatorDefault, kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        kSecAccessControlPrivateKeyUsage | kSecAccessControlBiometryCurrentSet, &cfError);
    LAContext* context = [[LAContext alloc] init];
    context.localizedReason = [[NSString alloc] initWithBytes:reason.data()
                                                       length:reason.size()
                                                     encoding:NSUTF8StringEncoding];
    // No "Use Password" key in the system sheet: the vault password is typed
    // into Vex's own field, never into an OS dialog.
    context.localizedFallbackTitle = @"";
    context.interactionNotAllowed = !interactive;
    if (access == nullptr || context.localizedReason == nil) {
      failure = "access_control";
      if (access != nullptr) CFRelease(access);
    } else {
      sealed->context = CFBridgingRetain(context);
      NSDictionary* attributes = @{
        (__bridge id)kSecAttrKeyType : (__bridge id)kSecAttrKeyTypeECSECPrimeRandom,
        (__bridge id)kSecAttrKeySizeInBits : @256,
        (__bridge id)kSecAttrTokenID : (__bridge id)kSecAttrTokenIDSecureEnclave,
        (__bridge id)kSecUseAuthenticationContext : context,
        (__bridge id)kSecPrivateKeyAttrs : @{
          (__bridge id)kSecAttrIsPermanent : @NO,
          (__bridge id)kSecAttrAccessControl : (__bridge id)access,
        },
      };
      sealed->key = SecKeyCreateRandomKey((__bridge CFDictionaryRef)attributes, &cfError);
      CFRelease(access);
      if (sealed->key == nullptr) {
        failure = "secure_enclave";
      } else {
        SecKeyRef publicKey = SecKeyCopyPublicKey(sealed->key);
        if (publicKey == nullptr) {
          failure = "public_key";
        } else {
          CFDataRef input = CFDataCreateWithBytesNoCopy(
              kCFAllocatorDefault, reinterpret_cast<const UInt8*>(plain.data()),
              static_cast<CFIndex>(plain.size()), kCFAllocatorNull);
          sealed->ciphertext = SecKeyCreateEncryptedData(
              publicKey, kSecKeyAlgorithmECIESEncryptionCofactorVariableIVX963SHA256AESGCM, input,
              &cfError);
          CFRelease(input);
          CFRelease(publicKey);
          if (sealed->ciphertext == nullptr) failure = "encrypt";
        }
      }
    }
    if (cfError != nullptr) CFRelease(cfError);
  }
  Wipe(plain.data(), plain.size());

  if (failure != nullptr) {
    ReleaseSealed(sealed);
    delete sealed;
    return ThrowCoded(env, "seal_failed", failure);
  }

  napi_value external;
  if (napi_create_external(env, sealed, FinalizeSealed, nullptr, &external) != napi_ok) {
    ReleaseSealed(sealed);
    delete sealed;
    return ThrowCoded(env, "seal_failed", "external");
  }
  napi_type_tag_object(env, external, &kSealedTag);
  return external;
}

Sealed* SealedFrom(napi_env env, napi_value value) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_external) return nullptr;
  bool tagged = false;
  if (napi_check_object_type_tag(env, value, &kSealedTag, &tagged) != napi_ok || !tagged) return nullptr;
  void* data = nullptr;
  if (napi_get_value_external(env, value, &data) != napi_ok) return nullptr;
  return static_cast<Sealed*>(data);
}

// discard(sealed): drops the key and the ciphertext now rather than at GC.
napi_value Discard(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc >= 1) {
    Sealed* sealed = SealedFrom(env, argv[0]);
    // In flight, the worker owns the key until it completes; the completion
    // releases it on success, and the caller discards again after a failure.
    if (sealed != nullptr && !sealed->busy) ReleaseSealed(sealed);
  }
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  return undefined;
}

struct UnsealWork {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  napi_ref sealedRef = nullptr;  // keeps the external alive while in flight
  Sealed* sealed = nullptr;
  std::vector<char> plain;
  const char* code = nullptr;  // null on success
};

const char* CodeForDecryptError(CFErrorRef error) {
  if (error == nullptr) return "error";
  NSError* ns = (__bridge NSError*)error;
  if ([ns.domain isEqualToString:LAErrorDomain]) {
    switch (ns.code) {
      case LAErrorUserCancel:
      case LAErrorSystemCancel:
      case LAErrorAppCancel:
      case LAErrorUserFallback:
        return "cancelled";
      case LAErrorNotInteractive:
        return "not_interactive";
      case LAErrorAuthenticationFailed:
        return "failed";
      case LAErrorBiometryLockout:
        return "lockout";
      case LAErrorBiometryNotAvailable:
      case LAErrorBiometryNotEnrolled:
      case LAErrorPasscodeNotSet:
        return "unavailable";
      default:
        return "error";
    }
  }
  return "error";
}

void ExecuteUnseal(napi_env, void* data) {
  UnsealWork* work = static_cast<UnsealWork*>(data);
  @autoreleasepool {
    CFErrorRef cfError = nullptr;
    // The key carries its own context (bound at creation), so this is where
    // the Touch ID sheet appears; the call blocks this worker thread, never
    // the main thread, until the person touches, cancels or fails.
    CFDataRef plain = SecKeyCreateDecryptedData(
        work->sealed->key, kSecKeyAlgorithmECIESEncryptionCofactorVariableIVX963SHA256AESGCM,
        work->sealed->ciphertext, &cfError);
    if (plain == nullptr) {
      work->code = CodeForDecryptError(cfError);
    } else {
      const UInt8* bytes = CFDataGetBytePtr(plain);
      CFIndex length = CFDataGetLength(plain);
      work->plain.assign(reinterpret_cast<const char*>(bytes), reinterpret_cast<const char*>(bytes) + length);
      Wipe(const_cast<UInt8*>(bytes), static_cast<size_t>(length));
      CFRelease(plain);
      if (work->plain.empty()) work->code = "error";
    }
    if (cfError != nullptr) CFRelease(cfError);
  }
}

void CompleteUnseal(napi_env env, napi_status status, void* data) {
  UnsealWork* work = static_cast<UnsealWork*>(data);
  if (status != napi_ok && work->code == nullptr) work->code = "error";
  if (work->code == nullptr) {
    napi_value value;
    if (napi_create_string_utf8(env, work->plain.data(), work->plain.size(), &value) == napi_ok) {
      napi_resolve_deferred(env, work->deferred, value);
    } else {
      napi_reject_deferred(env, work->deferred, MakeCodedError(env, "error", "unseal failed"));
    }
  } else {
    napi_reject_deferred(env, work->deferred, MakeCodedError(env, work->code, "unseal failed"));
  }
  Wipe(work->plain.data(), work->plain.size());
  work->sealed->busy = false;
  // A success consumed the context's one touch: drop it with the key.
  if (work->code == nullptr) ReleaseSealed(work->sealed);
  napi_delete_reference(env, work->sealedRef);
  napi_delete_async_work(env, work->work);
  delete work;
}

// unseal(sealed): Promise<string>. Shows the Touch ID sheet. A success
// consumes `sealed`; a failure leaves it for another try.
napi_value Unseal(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  napi_value promise;
  napi_deferred deferred;
  napi_create_promise(env, &deferred, &promise);
  Sealed* sealed = argc >= 1 ? SealedFrom(env, argv[0]) : nullptr;
  if (sealed == nullptr || sealed->key == nullptr || sealed->ciphertext == nullptr) {
    napi_reject_deferred(env, deferred, MakeCodedError(env, "invalid_argument", "nothing sealed"));
    return promise;
  }
  if (sealed->busy) {
    napi_reject_deferred(env, deferred, MakeCodedError(env, "busy", "an unseal is in flight"));
    return promise;
  }

  UnsealWork* work = new UnsealWork();
  work->deferred = deferred;
  work->sealed = sealed;
  sealed->busy = true;
  napi_create_reference(env, argv[0], 1, &work->sealedRef);

  napi_value name;
  napi_create_string_utf8(env, "vex_biometric_unseal", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, ExecuteUnseal, CompleteUnseal, work, &work->work);
  napi_queue_async_work(env, work->work);
  return promise;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"status", nullptr, Status, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"seal", nullptr, Seal, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"unseal", nullptr, Unseal, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"discard", nullptr, Discard, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  napi_value platform;
  napi_create_string_utf8(env, "darwin", NAPI_AUTO_LENGTH, &platform);
  napi_set_named_property(env, exports, "platform", platform);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
