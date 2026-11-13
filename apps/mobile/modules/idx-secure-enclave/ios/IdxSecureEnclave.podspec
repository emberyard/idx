Pod::Spec.new do |s|
  s.name           = 'IdxSecureEnclave'
  s.version        = '0.0.1'
  s.summary        = 'IDX Secure Enclave approval key'
  s.homepage       = 'https://emberyard.dev'
  s.license        = 'MIT'
  s.author         = 'IDX'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'LocalAuthentication', 'Security'
  s.source_files   = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
