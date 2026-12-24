#import "AppDelegate.h"

#import <React/RCTBridgeModule.h>
#import <React/RCTBundleURLProvider.h>
#import <React/RCTConstants.h>
#if __has_include(<Firebase/Firebase.h>)
#import <Firebase/Firebase.h>
#endif

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions
{
#if __has_include(<Firebase/Firebase.h>)
  if ([[NSBundle mainBundle] pathForResource:@"GoogleService-Info" ofType:@"plist"] != nil && [FIRApp defaultApp] == nil) {
    [FIRApp configure];
  }
#endif

  self.moduleName = @"PetrolpumpApp";
  // You can add your custom initial props in the dictionary below.
  // They will be passed down to the ViewController used by React Native.
  self.initialProps = @{};
  self.cachedLaunchOptions = launchOptions;

  // Window creation is handled by SceneDelegate for iOS UIScene lifecycle compliance (Xcode 27 / iOS 27 SDK).
  self.automaticallyLoadReactNativeWindow = NO;

  return [super application:application didFinishLaunchingWithOptions:launchOptions];
}

- (UISceneConfiguration *)application:(UIApplication *)application
    configurationForConnectingSceneSession:(UISceneSession *)connectingSceneSession
                                   options:(UISceneConnectionOptions *)options
{
  UISceneConfiguration *config = [[UISceneConfiguration alloc] initWithName:@"Default Configuration"
                                                               sessionRole:connectingSceneSession.role];
  config.delegateClass = [SceneDelegate class];
  return config;
}

- (NSURL *)sourceURLForBridge:(RCTBridge *)bridge
{
  return [self bundleURL];
}

- (NSURL *)bundleURL
{
#if DEBUG
  return [[RCTBundleURLProvider sharedSettings] jsBundleURLForBundleRoot:@"index"];
#else
  return [[NSBundle mainBundle] URLForResource:@"main" withExtension:@"jsbundle"];
#endif
}

@end

@implementation SceneDelegate

- (void)scene:(UIScene *)scene
    willConnectToSession:(UISceneSession *)session
                 options:(UISceneConnectionOptions *)connectionOptions
{
  if (![scene isKindOfClass:[UIWindowScene class]]) {
    return;
  }

  UIWindowScene *windowScene = (UIWindowScene *)scene;
  AppDelegate *appDelegate = (AppDelegate *)[UIApplication sharedApplication].delegate;

  UIView *rootView = [appDelegate.rootViewFactory viewWithModuleName:appDelegate.moduleName
                                                   initialProperties:appDelegate.initialProps
                                                       launchOptions:appDelegate.cachedLaunchOptions];

  UIWindow *window = [[UIWindow alloc] initWithWindowScene:windowScene];
  UIViewController *rootViewController = [appDelegate createRootViewController];
  [appDelegate setRootView:rootView toRootViewController:rootViewController];
  window.rootViewController = rootViewController;

  self.window = window;
  appDelegate.window = window;
  [window makeKeyAndVisible];
}

- (void)windowScene:(UIWindowScene *)windowScene
    didUpdateCoordinateSpace:(id<UICoordinateSpace>)previousCoordinateSpace
        interfaceOrientation:(UIInterfaceOrientation)previousInterfaceOrientation
             traitCollection:(UITraitCollection *)previousTraitCollection
{
  [[NSNotificationCenter defaultCenter] postNotificationName:RCTWindowFrameDidChangeNotification object:self];
}

@end

@interface ReceiptFileModule : NSObject <RCTBridgeModule, UIDocumentInteractionControllerDelegate>
@property (nonatomic, strong) UIDocumentInteractionController *documentController;
@end

@implementation ReceiptFileModule

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (UIViewController *)topViewController
{
  UIWindow *keyWindow = nil;
  for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
    if (scene.activationState == UISceneActivationStateForegroundActive &&
        [scene isKindOfClass:[UIWindowScene class]]) {
      UIWindowScene *windowScene = (UIWindowScene *)scene;
      for (UIWindow *window in windowScene.windows) {
        if (window.isKeyWindow) {
          keyWindow = window;
          break;
        }
      }
      if (!keyWindow && windowScene.windows.count > 0) {
        keyWindow = windowScene.windows.firstObject;
      }
      break;
    }
  }
  UIViewController *topVC = keyWindow.rootViewController;
  while (topVC.presentedViewController) {
    topVC = topVC.presentedViewController;
  }
  return topVC;
}

RCT_EXPORT_METHOD(openPdf:(NSString *)filePath
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  if (!filePath || filePath.length == 0) {
    reject(@"INVALID_PATH", @"PDF file path is empty", nil);
    return;
  }

  NSString *cleanPath = [filePath hasPrefix:@"file://"]
    ? [[NSURL URLWithString:filePath] path]
    : filePath;
  if (!cleanPath || ![[NSFileManager defaultManager] fileExistsAtPath:cleanPath]) {
    reject(@"FILE_NOT_FOUND", @"PDF file does not exist", nil);
    return;
  }

  NSURL *fileURL = [NSURL fileURLWithPath:cleanPath];
  self.documentController = [UIDocumentInteractionController interactionControllerWithURL:fileURL];
  self.documentController.delegate = self;

  BOOL presented = [self.documentController presentPreviewAnimated:YES];
  if (presented) {
    resolve(@YES);
  } else {
    UIViewController *rootVC = [self topViewController];
    if (rootVC) {
      BOOL menuPresented = [self.documentController presentOptionsMenuFromRect:rootVC.view.bounds
                                                                        inView:rootVC.view
                                                                      animated:YES];
      resolve(@(menuPresented));
    } else {
      reject(@"PRESENT_FAILED", @"Unable to present PDF viewer", nil);
    }
  }
}

- (UIViewController *)documentInteractionControllerViewControllerForPreview:(UIDocumentInteractionController *)controller
{
  return [self topViewController];
}

@end
