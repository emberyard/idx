# IDX-1356: the iPhone app finds the Mac on the same Wi-Fi (local Expo module, autolinked from apps/mobile/modules).
Pod::Spec.new do |s|
  s.name           = 'IdxFind'
  s.version        = '1.0.0'
  s.summary        = 'IDX find: browses Bonjour for the Mac on this Wi-Fi and resolves it to an IPv4 address and port'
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
