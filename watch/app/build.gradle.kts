import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Properties

// The upload key for Google Play lives outside the repository. Without it the
// release build is left unsigned; debug builds never need it.
val keys = rootProject.file("../private/keystore.properties").takeIf { it.exists() }?.let { file ->
    Properties().apply { file.inputStream().use(::load) }
}

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.gabrielemagno.padwalk"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.gabrielemagno.padwalk"
        minSdk = 30
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
    }
    signingConfigs {
        if (keys != null) {
            create("upload") {
                storeFile = rootProject.file("../private/${keys.getProperty("storeFile")}")
                storePassword = keys.getProperty("storePassword")
                keyAlias = keys.getProperty("keyAlias")
                keyPassword = keys.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("upload")
        }
    }
    buildFeatures {
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

dependencies {
    // The session's entry on the watch face and in the recent apps list.
    implementation("androidx.core:core:1.13.1")
    implementation("androidx.wear:wear-ongoing:1.0.0")
    testImplementation("junit:junit:4.13.2")
}
