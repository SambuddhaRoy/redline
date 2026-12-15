plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// release.ps1 passes the app's version and makes the key. Without them this is a local build signed with the debug key.
val redline = (findProperty("redlineVersion") as String?) ?: "0.0.1"
val key = File(System.getProperty("user.home"), ".tauri/redline-android.jks")

android {
    namespace = "app.redline.remote"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.redline.remote"
        minSdk = 30
        targetSdk = 36
        versionCode = redline.split(".").fold(0) { n, part -> n * 100 + part.toInt() } // 1.2.3 -> 10203
        versionName = redline
    }
    // the password is no secret: the file is what has to stay private, like redline.key next to it
    if (key.exists()) signingConfigs.create("redline") { storeFile = key; storePassword = "redline"; keyAlias = "redline"; keyPassword = "redline" }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("redline") ?: signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    // no Material: every surface here is drawn by hand
    implementation(platform("androidx.compose:compose-bom:2025.10.01"))
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.11.0")
}
