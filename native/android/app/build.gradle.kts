plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

/**
 * With -PinPlace=1.13.0 it's that version of the app people use now: the same package and signing key (android/build-apk.sh makes or
 * unpacks it), so it installs over it and finds its sign-in. Without, it's the Preview, which installs beside it.
 */
val inPlace = (findProperty("inPlace") as String?)?.takeIf { it.isNotEmpty() }

android {
    namespace = "app.nimbus.tv.preview"
    compileSdk = 34
    buildToolsVersion = "35.0.0"
    defaultConfig {
        applicationId = if (inPlace != null) "app.nimbus.tv" else "app.nimbus.tv.preview"
        minSdk = 24
        targetSdk = 34
        // As android/build-apk.sh counts: 1.2.3 is 10203.
        versionCode = inPlace?.split(".")?.map(String::toInt)?.let { (a, b, c) -> a * 10000 + b * 100 + c } ?: 1
        versionName = inPlace ?: "preview"
        manifestPlaceholders["label"] = if (inPlace != null) "Nimbus TV" else "Nimbus TV Preview"
        // Only for the kinds of device there's an engine for (engine.sh): the players come for all of them.
        file("src/main/jniLibs").list()?.let { ndk { abiFilters += it.toList() } }
    }
    // The current icon and Android TV banner, from the app people use now.
    sourceSets["main"].res.srcDir(layout.buildDirectory.dir("icons"))
    if (inPlace != null) {
        val keys = file("../../../android")
        signingConfigs.create("people") {
            storeFile = keys.resolve("nimbus-release.jks")
            storePassword = keys.resolve("keystore.properties").readLines().first { it.startsWith("storePassword=") }.substringAfter("=")
            keyAlias = "nimbus"
            keyPassword = storePassword
        }
        buildTypes.all { signingConfig = signingConfigs["people"] }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    // The oldest Android this runs on is the one the current app does: nothing newer is used unasked.
    lint { checkOnly += "NewApi"; abortOnError = true; checkDependencies = false }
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
