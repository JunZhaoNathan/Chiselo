import Foundation
import Sparkle

@MainActor
final class ChiseloUpdateUserDriver: SPUStandardUserDriver {
    override func showUpdateNotFoundWithError(_ error: Error, acknowledgement: @escaping () -> Void) {
        let original = error as NSError
        guard let reason = original.userInfo[SPUNoUpdateFoundReasonKey] as? NSNumber,
              reason.intValue == SPUNoUpdateFoundReason.onNewerThanLatestVersion.rawValue,
              let latest = original.userInfo[SPULatestAppcastItemFoundKey] as? SUAppcastItem,
              let currentVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              let currentBuild = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String else {
            super.showUpdateNotFoundWithError(error, acknowledgement: acknowledgement)
            return
        }

        var info = original.userInfo
        info[NSLocalizedDescriptionKey] = "当前运行的版本高于线上版本"
        info[NSLocalizedRecoverySuggestionErrorKey] = "当前版本：\(currentVersion)（构建 \(currentBuild)）\n线上版本：\(latest.displayVersionString)（构建 \(latest.versionString)）\n目前没有可安装的更新。"
        // Keep Sparkle's progress cleanup, acknowledgement and version history.
        super.showUpdateNotFoundWithError(
            NSError(domain: original.domain, code: original.code, userInfo: info),
            acknowledgement: acknowledgement
        )
    }
}
