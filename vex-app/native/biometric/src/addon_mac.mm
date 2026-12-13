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
// SILENT TOUCH ID, the Mac login's way (`unsealEmbedded`). Apple's
// LocalAuthenticationEmbeddedUI (macOS 12) pairs an `LAAuthenticationView`
// with an LAContext: "When `evaluatePolicy` or `evaluateAccessControl` is
// called on this context, the UI will be presented using this view rather
// than using the standard authentication alert" (LAAuthenticationView.h).
// So the lock screen asks for this view over its fingerprint cell, in the
// window's own content view, and evaluates the key's access control on the
// key's own context: the glyph is the cue, the sensor listens, and no system
// sheet appears. The operation is `UseKeyKeyExchange`: an ECIES decrypt with
// a Secure Enclave key is an ECDH key exchange inside the enclave, and the
// key's ACL refuses `UseKeyDecrypt` ("ACL operation is not allowed: 'od'").
// After a match the context is authenticated, and the decrypt that follows
// runs on it without another touch; the success then consumes the seal, as
// `unseal` does.
//
// ONE EVALUATION PER SEAL. LocalAuthentication has one public way to stop an
// evaluation, `-[LAContext invalidate]`, and that kills the key's context for
// good. And a second evaluation on the same context does not run beside the
// first: one of them ends with LAErrorSystemCancel ("Canceled by another
// authentication"), and a probe on a throwaway key (2026-12-13) saw the NEW
// one end that way too. So the seal keeps one LAAuthenticationView and at most
// one pending evaluation, and every start after the first ADOPTS it:
//   - `unsealEmbedded` on a seal whose evaluation is still pending does not
//     evaluate again. It shows the seal's view over the new rect and hands the
//     new promise the evaluation already running.
//   - `cancelEmbedded` answers the waiting promise `cancelled` and HIDES the
//     view (`setHidden:`). The evaluation stays pending, for the next start to
//     adopt. LAAuthenticationView.h says nothing about hidden views; the probe
//     saw an evaluation outlive its view's removal from the window (a later
//     evaluation still had to cancel it), and hiding is less than removal. If
//     the system ever ended a hidden evaluation, its reply clears it and the
//     next start begins one: still never two.
//   - `discard` (a re-seal after a typed password, the feature off) is the one
//     place that invalidates; the evaluation ends with LAErrorAppCancel.
//   - An evaluation that ends by itself (a failed finger, the system's cancel)
//     answers its promise, if any, with the code and the raw LAError domain
//     and code (`laDomain`, `laCode`, not secret), and the next start begins a
//     new one.
// A finger that matches while nobody waits (the view hidden) authenticates the
// context with no one to hand the password to: the seal is spent (invalidated
// and released) and nothing is decrypted, exactly as before.
//
// The plaintext crosses this boundary twice: in through `seal`, out through
// `unseal` or `unsealEmbedded`. Native copies are wiped before they are
// released. Nothing here logs.

#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <LocalAuthenticationEmbeddedUI/LocalAuthenticationEmbeddedUI.h>
#import <Security/Security.h>
#include <CommonCrypto/CommonDigest.h>
#include <node_api.h>
#include <string.h>
#include <atomic>
#include <cmath>
#include <string>
#include <vector>

namespace {

const napi_type_tag kSealedTag = {0x5665785365616c65ULL, 0x6454696431763031ULL};

struct Evaluation;

struct Sealed {
  SecKeyRef key = nullptr;               // retained; the Secure Enclave private key
  CFDataRef ciphertext = nullptr;        // retained; ECIES output
  CFTypeRef context = nullptr;           // retained LAContext bound to `key`
  SecAccessControlRef access = nullptr;  // retained; the key's access control, for the embedded evaluation
  bool busy = false;                     // a sheet unseal (`unseal`) is in flight
  CFTypeRef view = nullptr;              // retained LAAuthenticationView paired with `context`; main thread only
  Evaluation* evaluation = nullptr;      // the embedded evaluation pending on `context`, if any
};

// Takes the view out of its window and lets it go, on the main thread.
void DropView(CFTypeRef view) {
  if (view == nullptr) return;
  if ([NSThread isMainThread]) {
    [(__bridge NSView*)view removeFromSuperview];
    CFRelease(view);
    return;
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    [(__bridge NSView*)view removeFromSuperview];
    CFRelease(view);
  });
}

void ReleaseSealed(Sealed* sealed) {
  if (sealed == nullptr) return;
  DropView(sealed->view);
  sealed->view = nullptr;
  if (sealed->context != nullptr) {
    LAContext* context = (__bridge LAContext*)sealed->context;
    [context invalidate];
    CFRelease(sealed->context);
  }
  if (sealed->key != nullptr) CFRelease(sealed->key);
  if (sealed->ciphertext != nullptr) CFRelease(sealed->ciphertext);
  if (sealed->access != nullptr) CFRelease(sealed->access);
  sealed->key = nullptr;
  sealed->ciphertext = nullptr;
  sealed->context = nullptr;
  sealed->access = nullptr;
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
      // Kept, not released: the embedded unseal evaluates this same access
      // control on the key's context before it decrypts.
      sealed->access = access;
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

void AnswerCancelled(napi_env env, Evaluation* evaluation);
Evaluation* WaitingOn(Sealed* sealed);

// discard(sealed): drops the key and the ciphertext now rather than at GC.
napi_value Discard(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc >= 1) {
    Sealed* sealed = SealedFrom(env, argv[0]);
    // A promise waiting on this seal's evaluation is answered `cancelled`; the
    // release below invalidates the context, which ends the evaluation
    // (LAErrorAppCancel), and drops the view. The one place that invalidates.
    if (sealed != nullptr) AnswerCancelled(env, WaitingOn(sealed));
    // In flight, the worker owns the key until it completes; the completion
    // releases it on success, and the caller discards again after a failure.
    if (sealed != nullptr && !sealed->busy) ReleaseSealed(sealed);
  }
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  return undefined;
}

// The raw error behind a refusal, for the main process's log: a domain and a
// number (an LAError such as -4, or an OSStatus). Never secret.
struct ErrorDetail {
  bool present = false;
  std::string domain;
  long code = 0;
};

struct UnsealWork {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  napi_ref sealedRef = nullptr;  // keeps the external alive while in flight
  Sealed* sealed = nullptr;
  std::vector<char> plain;
  const char* code = nullptr;  // null on success
  ErrorDetail detail;
};

const char* CodeForLAError(NSError* ns) {
  if (ns == nil) return "error";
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
      case LAErrorInvalidDimensions:
        // The embedded view could not be used where it was put.
        return "embedded_unavailable";
      default:
        return "error";
    }
  }
  return "error";
}

const char* CodeForDecryptError(CFErrorRef error) {
  return CodeForLAError((__bridge NSError*)error);
}

void RecordError(ErrorDetail* detail, NSError* ns) {
  if (ns == nil) return;
  detail->present = true;
  detail->domain = ns.domain != nil ? std::string(ns.domain.UTF8String) : std::string();
  detail->code = static_cast<long>(ns.code);
}

napi_value MakeDetailedError(napi_env env, const char* code, const char* message, const ErrorDetail& detail) {
  napi_value error = MakeCodedError(env, code, message);
  if (detail.present) {
    napi_value domain;
    napi_value number;
    napi_create_string_utf8(env, detail.domain.c_str(), detail.domain.size(), &domain);
    napi_create_int64(env, static_cast<int64_t>(detail.code), &number);
    napi_set_named_property(env, error, "laDomain", domain);
    napi_set_named_property(env, error, "laCode", number);
  }
  return error;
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
      RecordError(&work->detail, (__bridge NSError*)cfError);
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
    napi_reject_deferred(env, work->deferred, MakeDetailedError(env, work->code, "unseal failed", work->detail));
  }
  Wipe(work->plain.data(), work->plain.size());
  work->sealed->busy = false;
  // A success consumed the context's one touch: drop it with the key.
  if (work->code == nullptr) ReleaseSealed(work->sealed);
  napi_delete_reference(env, work->sealedRef);
  napi_delete_async_work(env, work->work);
  delete work;
}

// ---------------------------------------------------------------------------
// unsealEmbedded / moveEmbedded / cancelEmbedded: the silent Touch ID.
// Everything that touches the view runs on the main thread, which is where
// Electron's main-process JavaScript (and so every call here) runs.
// ---------------------------------------------------------------------------

struct Evaluation {
  Sealed* sealed = nullptr;
  napi_ref sealedRef = nullptr;          // keeps the external alive until the reply is handled
  napi_threadsafe_function tsfn = nullptr;
  SecKeyRef key = nullptr;               // retained copy, so a discard cannot pull it from under the decrypt
  CFDataRef ciphertext = nullptr;        // retained copy
  napi_deferred waiter = nullptr;        // the promise waiting on it; main thread only
  std::atomic<bool> waiting{false};      // `waiter != nullptr`, for the reply's thread
  // Written on the reply's thread before it calls the tsfn, read in CallEvaluation.
  bool matched = false;                  // a finger matched: the context is authenticated
  const char* code = nullptr;            // null on success
  ErrorDetail detail;
  std::vector<char> plain;
};

// The one evaluation whose promise is waiting, if any, across every seal.
Evaluation* g_waiting = nullptr;

Evaluation* WaitingOn(Sealed* sealed) {
  return g_waiting != nullptr && g_waiting->sealed == sealed ? g_waiting : nullptr;
}

struct PlaceRect {
  double x = 0;
  double y = 0;
  double width = 0;
  double height = 0;
};

bool ReadNumber(napi_env env, napi_value object, const char* name, double* out) {
  napi_value value;
  napi_valuetype type = napi_undefined;
  if (napi_get_named_property(env, object, name, &value) != napi_ok) return false;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_number) return false;
  if (napi_get_value_double(env, value, out) != napi_ok) return false;
  return std::isfinite(*out);
}

// `{ x, y, width, height }` in the window content's points, top-left origin.
bool ReadPlaceRect(napi_env env, napi_value value, PlaceRect* rect) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_object) return false;
  if (!ReadNumber(env, value, "x", &rect->x) || !ReadNumber(env, value, "y", &rect->y) ||
      !ReadNumber(env, value, "width", &rect->width) || !ReadNumber(env, value, "height", &rect->height)) {
    return false;
  }
  return rect->width > 0 && rect->height > 0;
}

// The largest control size whose glyph fits the cell (128, 64, 32 and 16
// points, measured on macOS 26), else the smallest. Measured on views paired
// with a throwaway context: only the one view kept is ever paired with the
// seal's own, so no other view of that context is made and dropped.
LAAuthenticationView* MakeAuthenticationView(LAContext* context, const PlaceRect& rect) {
  const NSControlSize sizes[] = {NSControlSizeLarge, NSControlSizeRegular, NSControlSizeSmall, NSControlSizeMini};
  NSControlSize chosen = NSControlSizeMini;
  @autoreleasepool {
    LAContext* scratch = [[LAContext alloc] init];
    for (NSControlSize size : sizes) {
      NSSize fitting = [[LAAuthenticationView alloc] initWithContext:scratch controlSize:size].fittingSize;
      if (fitting.width <= rect.width && fitting.height <= rect.height) {
        chosen = size;
        break;
      }
    }
    [scratch invalidate];
  }
  return [[LAAuthenticationView alloc] initWithContext:context controlSize:chosen];
}

// Centres the glyph on the cell. The rect is top-left in the content's
// points; AppKit's origin is bottom-left unless the host view is flipped.
void PlaceView(NSView* view, NSView* host, const PlaceRect& rect) {
  NSSize fitting = view.fittingSize;
  CGFloat width = fitting.width > 0 ? fitting.width : rect.width;
  CGFloat height = fitting.height > 0 ? fitting.height : rect.height;
  CGFloat centerX = rect.x + rect.width / 2;
  CGFloat centerTop = rect.y + rect.height / 2;
  CGFloat centerY = host.isFlipped ? centerTop : host.bounds.size.height - centerTop;
  view.frame = NSMakeRect(round(centerX - width / 2), round(centerY - height / 2), width, height);
}

void HideView(Sealed* sealed) {
  if (sealed->view != nullptr) [(__bridge NSView*)sealed->view setHidden:YES];
}

// The seal's one view, made the first time, over `rect` in `host` and shown.
void ShowView(Sealed* sealed, NSView* host, const PlaceRect& rect) {
  if (sealed->view == nullptr) {
    sealed->view = CFBridgingRetain(MakeAuthenticationView((__bridge LAContext*)sealed->context, rect));
  }
  NSView* view = (__bridge NSView*)sealed->view;
  // Above the web contents' own view, so the glyph draws over its cell.
  if (view.superview != host) [host addSubview:view positioned:NSWindowAbove relativeTo:nil];
  PlaceView(view, host, rect);
  [view setHidden:NO];
}

void Wait(Evaluation* evaluation, napi_deferred deferred) {
  evaluation->waiter = deferred;
  evaluation->waiting.store(true);
  g_waiting = evaluation;
}

// Takes the waiting promise off an evaluation; the evaluation itself goes on.
napi_deferred Unwait(Evaluation* evaluation) {
  napi_deferred deferred = evaluation->waiter;
  evaluation->waiter = nullptr;
  evaluation->waiting.store(false);
  if (g_waiting == evaluation) g_waiting = nullptr;
  return deferred;
}

// The waiting promise answers `cancelled` (Vex's own stop, so no LAError) and
// the view hides. The evaluation stays pending, for the next start to adopt.
void AnswerCancelled(napi_env env, Evaluation* evaluation) {
  if (evaluation == nullptr || evaluation->waiter == nullptr) return;
  napi_deferred deferred = Unwait(evaluation);
  HideView(evaluation->sealed);
  napi_reject_deferred(env, deferred, MakeCodedError(env, "cancelled", "unseal cancelled"));
}

// The decrypt on an authenticated context: no prompt.
void DecryptInto(Evaluation* evaluation) {
  @autoreleasepool {
    CFErrorRef cfError = nullptr;
    CFDataRef plain = SecKeyCreateDecryptedData(evaluation->key,
                                                kSecKeyAlgorithmECIESEncryptionCofactorVariableIVX963SHA256AESGCM,
                                                evaluation->ciphertext, &cfError);
    if (plain == nullptr) {
      evaluation->code = CodeForDecryptError(cfError);
      RecordError(&evaluation->detail, (__bridge NSError*)cfError);
    } else {
      const UInt8* bytes = CFDataGetBytePtr(plain);
      CFIndex length = CFDataGetLength(plain);
      evaluation->plain.assign(reinterpret_cast<const char*>(bytes), reinterpret_cast<const char*>(bytes) + length);
      Wipe(const_cast<UInt8*>(bytes), static_cast<size_t>(length));
      CFRelease(plain);
      if (evaluation->plain.empty()) evaluation->code = "error";
    }
    if (cfError != nullptr) CFRelease(cfError);
  }
}

void FinalizeEvaluation(napi_env env, void* data, void*) {
  Evaluation* evaluation = static_cast<Evaluation*>(data);
  if (g_waiting == evaluation) g_waiting = nullptr;
  if (evaluation->key != nullptr) CFRelease(evaluation->key);
  if (evaluation->ciphertext != nullptr) CFRelease(evaluation->ciphertext);
  if (evaluation->sealedRef != nullptr && env != nullptr) napi_delete_reference(env, evaluation->sealedRef);
  Wipe(evaluation->plain.data(), evaluation->plain.size());
  delete evaluation;
}

// On the JS thread, once the evaluation (and on a match with a promise
// waiting, the decrypt) is over.
void CallEvaluation(napi_env env, napi_value, void* context, void*) {
  Evaluation* evaluation = static_cast<Evaluation*>(context);
  if (env == nullptr) return;  // the environment is going away; the finalizer cleans up
  Sealed* sealed = evaluation->sealed;
  const bool sameSeal = sealed->key != nullptr && sealed->key == evaluation->key;
  if (sealed->evaluation == evaluation) sealed->evaluation = nullptr;
  if (evaluation->waiter != nullptr) {
    // A finger matched just as a start adopted this evaluation: the reply's
    // thread saw nobody waiting and left the decrypt to here.
    if (evaluation->matched && evaluation->code == nullptr && evaluation->plain.empty()) DecryptInto(evaluation);
    napi_deferred deferred = Unwait(evaluation);
    if (evaluation->code == nullptr) {
      napi_value value;
      if (napi_create_string_utf8(env, evaluation->plain.data(), evaluation->plain.size(), &value) == napi_ok) {
        napi_resolve_deferred(env, deferred, value);
      } else {
        napi_reject_deferred(env, deferred, MakeCodedError(env, "error", "unseal failed"));
      }
      // A success consumed the context's one touch: drop it with the key.
      if (sameSeal) ReleaseSealed(sealed);
    } else {
      if (sameSeal) HideView(sealed);
      napi_reject_deferred(env, deferred, MakeDetailedError(env, evaluation->code, "unseal failed", evaluation->detail));
    }
  } else if (evaluation->matched && sameSeal) {
    // Matched while nobody waited: the context is authenticated with no one
    // to hand the password to, so the seal is spent, as a success spends it.
    if (!sealed->busy) ReleaseSealed(sealed);
  }
  Wipe(evaluation->plain.data(), evaluation->plain.size());
  evaluation->plain.clear();
  if (evaluation->sealedRef != nullptr) {
    napi_delete_reference(env, evaluation->sealedRef);
    evaluation->sealedRef = nullptr;
  }
}

// On a global queue after the reply: decrypt on a match if a promise is
// waiting, then hand over to JS.
void FinishEvaluation(Evaluation* evaluation, BOOL success, NSError* error) {
  if (!success) {
    evaluation->code = CodeForLAError(error);
    RecordError(&evaluation->detail, error);
  } else {
    evaluation->matched = true;
    if (evaluation->waiting.load()) DecryptInto(evaluation);
  }
  napi_threadsafe_function tsfn = evaluation->tsfn;
  napi_call_threadsafe_function(tsfn, nullptr, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(tsfn, napi_tsfn_release);
}

napi_value RejectedPromise(napi_env env, const char* code, const char* message) {
  napi_value promise;
  napi_deferred deferred;
  napi_create_promise(env, &deferred, &promise);
  napi_reject_deferred(env, deferred, MakeCodedError(env, code, message));
  return promise;
}

// unsealEmbedded(sealed, contentView: Buffer, rect): Promise<string>.
// `contentView` is `BrowserWindow.getNativeWindowHandle()` (the NSView*), the
// rect is where the glyph goes, in that view's points from its top-left. No
// system sheet: the seal's view over the rect is the prompt. A success
// consumes `sealed`; a failure or a cancel leaves it for another try. With an
// evaluation still pending on this seal (one a cancel hid), this ADOPTS it and
// never evaluates again (see ONE EVALUATION PER SEAL). A newer call answers
// the promise before it `cancelled`. Rejects `embedded_unavailable` when the
// view cannot be used here (the caller falls back to `unseal`), `busy` while a
// sheet unseal of this seal is in flight.
napi_value UnsealEmbedded(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  // The view is AppKit's: main thread only. The deployment target is 12.0,
  // where LocalAuthenticationEmbeddedUI first ships.
  if (![NSThread isMainThread]) return RejectedPromise(env, "embedded_unavailable", "not on the main thread");
  Sealed* sealed = argc >= 1 ? SealedFrom(env, argv[0]) : nullptr;
  if (sealed == nullptr || sealed->key == nullptr || sealed->ciphertext == nullptr || sealed->context == nullptr ||
      sealed->access == nullptr) {
    return RejectedPromise(env, "invalid_argument", "nothing sealed");
  }
  bool isBuffer = false;
  void* bytes = nullptr;
  size_t length = 0;
  if (argc < 3 || napi_is_buffer(env, argv[1], &isBuffer) != napi_ok || !isBuffer ||
      napi_get_buffer_info(env, argv[1], &bytes, &length) != napi_ok || length < sizeof(void*)) {
    return RejectedPromise(env, "invalid_argument", "unsealEmbedded expects a window handle");
  }
  PlaceRect rect;
  if (!ReadPlaceRect(env, argv[2], &rect)) return RejectedPromise(env, "invalid_argument", "unsealEmbedded expects a rect");
  if (sealed->busy) return RejectedPromise(env, "busy", "an unseal is in flight");

  void* raw = nullptr;
  memcpy(&raw, bytes, sizeof(void*));
  NSView* host = (__bridge NSView*)raw;
  if (host == nil || ![host isKindOfClass:[NSView class]] || host.window == nil) {
    return RejectedPromise(env, "embedded_unavailable", "no window to host the view");
  }

  // One promise waiting at a time: a newer request (a click on the glyph, a
  // remount) answers the older one. Its evaluation is not touched.
  AnswerCancelled(env, g_waiting);
  ShowView(sealed, host, rect);
  napi_value promise;
  napi_deferred deferred;
  napi_create_promise(env, &deferred, &promise);
  if (sealed->evaluation != nullptr) {
    Wait(sealed->evaluation, deferred);
    return promise;
  }

  Evaluation* evaluation = new Evaluation();
  napi_value name;
  napi_create_string_utf8(env, "vex_biometric_unseal_embedded", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, nullptr, nullptr, name, 0, 1, evaluation, FinalizeEvaluation, evaluation,
                                      CallEvaluation, &evaluation->tsfn) != napi_ok) {
    delete evaluation;
    HideView(sealed);
    napi_reject_deferred(env, deferred, MakeCodedError(env, "embedded_unavailable", "no callback"));
    return promise;
  }
  // Never keeps the process alive: a quit while the glyph waits just quits.
  napi_unref_threadsafe_function(env, evaluation->tsfn);
  napi_create_reference(env, argv[0], 1, &evaluation->sealedRef);
  evaluation->sealed = sealed;
  evaluation->key = (SecKeyRef)CFRetain(sealed->key);
  evaluation->ciphertext = (CFDataRef)CFRetain(sealed->ciphertext);
  sealed->evaluation = evaluation;
  Wait(evaluation, deferred);

  LAContext* context = (__bridge LAContext*)sealed->context;
  [context evaluateAccessControl:sealed->access
                       operation:LAAccessControlOperationUseKeyKeyExchange
                 localizedReason:context.localizedReason
                           reply:^(BOOL success, NSError* error) {
                             // Off LocalAuthentication's queue before the decrypt.
                             dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                               FinishEvaluation(evaluation, success, error);
                             });
                           }];
  return promise;
}

// embeddedPending(sealed): boolean. True while an evaluation is pending on
// this seal, so the next `unsealEmbedded` adopts it rather than starting one.
// For the main process's log; never prompts.
napi_value EmbeddedPending(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  Sealed* sealed = argc >= 1 ? SealedFrom(env, argv[0]) : nullptr;
  napi_value result;
  napi_get_boolean(env, sealed != nullptr && sealed->evaluation != nullptr, &result);
  return result;
}

// moveEmbedded(rect): the glyph follows its cell (a resize, a zoom, a layout
// change). A no-op when nothing waits.
napi_value MoveEmbedded(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  PlaceRect rect;
  if ([NSThread isMainThread] && argc >= 1 && g_waiting != nullptr && g_waiting->sealed->view != nullptr &&
      ReadPlaceRect(env, argv[0], &rect)) {
    NSView* view = (__bridge NSView*)g_waiting->sealed->view;
    if (view.superview != nil) PlaceView(view, view.superview, rect);
  }
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  return undefined;
}

// cancelEmbedded(): the waiting promise answers `cancelled` and the view
// hides; the evaluation and the seal stay (see ONE EVALUATION PER SEAL).
napi_value CancelEmbedded(napi_env env, napi_callback_info) {
  AnswerCancelled(env, g_waiting);
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  return undefined;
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
  // A pending embedded evaluation is on the same context: a decrypt now would
  // present through its (hidden) view, not the sheet.
  if (sealed->busy || sealed->evaluation != nullptr) {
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
      {"unsealEmbedded", nullptr, UnsealEmbedded, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"moveEmbedded", nullptr, MoveEmbedded, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"cancelEmbedded", nullptr, CancelEmbedded, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"embeddedPending", nullptr, EmbeddedPending, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  napi_value platform;
  napi_create_string_utf8(env, "darwin", NAPI_AUTO_LENGTH, &platform);
  napi_set_named_property(env, exports, "platform", platform);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
