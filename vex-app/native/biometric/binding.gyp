{
  "targets": [
    {
      "target_name": "vex_biometric",
      "conditions": [
        [
          "OS=='mac'",
          {
            "sources": ["src/addon_mac.mm"],
            "defines": ["NAPI_VERSION=8"],
            "xcode_settings": {
              "CLANG_ENABLE_OBJC_ARC": "YES",
              "MACOSX_DEPLOYMENT_TARGET": "12.0",
              "OTHER_CFLAGS": ["-fobjc-arc", "-Wall", "-Wextra", "-Wno-unused-parameter"],
              "OTHER_CPLUSPLUSFLAGS": ["-fobjc-arc", "-Wall", "-Wextra", "-Wno-unused-parameter"]
            },
            "link_settings": {
              "libraries": [
                "-framework AppKit",
                "-framework Foundation",
                "-framework LocalAuthentication",
                "-framework LocalAuthenticationEmbeddedUI",
                "-framework Security"
              ]
            }
          }
        ],
        [
          "OS=='win'",
          {
            "sources": ["src/addon_win.cc"],
            "defines!": ["_HAS_EXCEPTIONS=0"],
            "defines": ["NAPI_VERSION=8", "_HAS_EXCEPTIONS=1", "NOMINMAX"],
            "msvs_settings": {
              "VCCLCompilerTool": {
                "ExceptionHandling": 1,
                "LanguageStandard": "stdcpp20",
                "AdditionalOptions": ["/permissive-", "/Zc:__cplusplus", "/bigobj"]
              }
            },
            "libraries": ["windowsapp.lib", "crypt32.lib", "bcrypt.lib", "user32.lib"]
          }
        ]
      ]
    }
  ]
}
