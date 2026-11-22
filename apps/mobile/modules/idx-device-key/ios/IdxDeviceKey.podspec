# IDX-1347: the iPhone app's device key (local Expo module, autolinked from apps/mobile/modules).
Pod::Spec.new do |s|
  s.name           = 'IdxDeviceKey'
  s.version        = '1.0.0'
  s.summary        = 'IDX device key: a P-256 key in the Secure Enclave that signs without a prompt'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'IDX'
  s.homepage       = 'https://github.com/emberyard/idx'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
