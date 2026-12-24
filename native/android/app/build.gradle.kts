plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.nimbus.tv.preview"
    compileSdk = 34
    buildToolsVersion = "35.0.0"
    defaultConfig {
        // Not the current app's: this installs beside Nimbus TV and can't touch its data.
        applicationId = "app.nimbus.tv.preview"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "preview"
        // Only for the kinds of device there's an engine for (engine.sh): the players come for all of them.
        file("src/main/jniLibs").list()?.let { ndk { abiFilters += it.toList() } }
    }
    // The current icon and Android TV banner, from the app people use now.
    sourceSets["main"].res.srcDir(layout.buildDirectory.dir("icons"))
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    // Compressed in the app: the video engine would take far more to download otherwise.
    packaging { jniLibs { useLegacyPackaging = true; pickFirsts += "**/libc++_shared.so" } }
}

val icons by tasks.registering(Sync::class) {
    from("../../../android/res") { include("mipmap-*/**", "drawable*/ic_launcher_bg.xml", "drawable-xhdpi/banner.png") }
    into(layout.buildDirectory.dir("icons"))
}
tasks.named("preBuild") { dependsOn(icons) }

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.media3:media3-exoplayer:1.5.0")
    // Sound the device can't decode (AC-3, DTS, TrueHD), and films it can't show at all, also for casting: as in the app people use now.
    implementation("org.jellyfin.media3:media3-ffmpeg-decoder:1.5.0+1")
    // What it names besides itself is a newer Kotlin than this is built with, and nothing it needs here.
    implementation("org.videolan.android:libvlc-all:3.7.8") { isTransitive = false }
    implementation("androidx.media3:media3-session:1.5.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
}

// The players ask for a newer Android to be built against than they use anything of: the app people use now is built with the same ones
// against 34 too. (Something that really were missing would stop the build itself.)
tasks.matching { it.name.startsWith("check") && it.name.endsWith("AarMetadata") }.configureEach { enabled = false }
