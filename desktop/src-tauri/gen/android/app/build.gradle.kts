import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

android {
    compileSdk = 36
    namespace = "pro.instantdb.collector"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "pro.instantdb.collector"
        minSdk = 24
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            // 自签 release（个人 app）：keystore/密码在本机 ~/android-dev（git 外），
            // 缺文件时 gradle 报错而不是悄悄出 unsigned apk
            signingConfig = signingConfigs.create("collector") {
                val home = System.getProperty("user.home")
                storeFile = file(System.getenv("COLLECTOR_KEYSTORE") ?: "$home/android-dev/collector.keystore")
                val pass = System.getenv("COLLECTOR_KEYSTORE_PASS")
                    ?: file("$home/android-dev/keystore-pass.txt").readText().trim()
                storePassword = pass
                keyAlias = "collector"
                keyPassword = pass
            }
            isMinifyEnabled = true
            proguardFiles(
                *fileTree(".") { include("**/*.pro") }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }
    buildFeatures {
        buildConfig = true
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // :notice 服务 WS 推送门铃（2026-11-29 collector_aabd10c2 多端通知延迟）
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    testImplementation("junit:junit:4.13.2")
    // JVM 单测要跑**真的** org.json（单元测试类路径上的 android.jar 是桩，方法一律抛
    // "Stub!"）——OverlayDispatcher 任务执行器的单测靠它（2026-12-22）。
    // 仅测试类路径，不进 APK；跑法见 OverlayDispatchJobTest。
    testImplementation("org.json:json:20240303")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = "tauri.build.gradle.kts")

// 快捷浮层（QuickPanel）的前端资源：wry 的 tauri.localhost 协议处理器只
// 服务主 WebView，浮层的独立 WebView 由 WebViewAssetLoader 从 APK assets
// 提供——构建时把 web/dist 拷进 assets 根（平铺：index.html 的绝对引用
// /assets/xxx.js 恰好映射 APK assets/assets/xxx.js；产物目录，gitignore）。
tasks.register<Copy>("copyOverlayAssets") {
    // 先清再拷：vite 产物带内容 hash，裸 Copy 会把上版旧文件累积在
    // src/main/assets/assets（16 版构建累积到 64MB/339 文件，APK 从 18MB
    // 涨到 40MB——2026-09-27 实锤）。清子目录即可，assets 根的
    // index.html 等由拷贝覆盖写、无累积
    doFirst { delete("src/main/assets/assets") }
    from("../../../../../web/dist")
    into("src/main/assets")
}
tasks.named("preBuild") { dependsOn("copyOverlayAssets") }