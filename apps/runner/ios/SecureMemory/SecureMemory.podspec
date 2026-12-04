Pod::Spec.new do |s|
  s.name         = 'SecureMemory'
  s.version      = '1.0.0'
  s.summary      = 'DAMZ SecureMemory Native Module'
  s.description  = 'Native module for secure wallet operations with biometric authentication'
  s.license      = { :type => 'MIT', :file => 'LICENSE' }
  s.author       = { 'DAMZ' => 'admin@damz.local' }
  s.homepage     = 'https://github.com/damz/damz'
  s.platform     = :ios, '16.0'
  s.source       = { :path => '.' }
  s.source_files = '*.swift', '*.h', '*.m'
  s.requires_arc = true
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_VERSION' => '5.9',
    'ENABLE_BITCODE' => 'NO'
  }
  s.user_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
  
  # React Native dependencies
  s.dependency 'React-Core'
  s.dependency 'React-RCTBridge'
  s.dependency 'React-RCTEventDispatcher'
  
  # Frameworks
  s.frameworks = 'LocalAuthentication', 'Security', 'Foundation', 'UIKit'
end