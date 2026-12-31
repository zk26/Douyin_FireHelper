package top.ikee002.douyinfirehelper

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.core.view.WindowCompat
import androidx.lifecycle.ViewModelProvider
import top.ikee002.douyinfirehelper.ui.AppRoot
import top.ikee002.douyinfirehelper.ui.AppVm
import top.ikee002.douyinfirehelper.ui.DfhTheme

/**
 * 唯一宿主 Activity：只负责权限、登录页回跳、边到边与 Compose 挂载。
 * 全部业务状态与动作在 [AppVm]，界面在 ui/ 包（Compose + Material3）。
 */
class MainActivity : AppCompatActivity() {

    private lateinit var vm: AppVm

    private val loginLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) vm.onLoginResult(this, true)
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        vm.log("INFO", if (granted) "已允许通知权限" else "未允许通知权限，提醒将无法弹出横幅")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        // 边到边由 Compose 内部处理（背景延伸到系统栏后面，内容用 insets 避让）

        vm = ViewModelProvider(this)[AppVm::class.java]
        vm.onAppStart(applicationContext)

        val version = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: ""
        } catch (_: Throwable) { "" }

        setContent {
            val s by vm.state.collectAsState()
            DfhTheme(s.theme) {
                AppRoot(
                    vm = vm,
                    version = version,
                    onOpenLogin = { loginLauncher.launch(android.content.Intent(this, LoginActivity::class.java)) },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // 进前台：自动拉起引擎（用户手动停过则不拉）+ 自动检查更新
        vm.autoStartEngineIfNeeded(applicationContext)
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        vm.autoCheckUpdate(applicationContext)
    }
}
