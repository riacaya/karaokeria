import java.util.Properties

plugins {
    id("com.android.application")
}

android {
    namespace = "com.riacaya.karaoke"
    compileSdk = 35

    // Tanda tangan release opsional: kunci tetap di secrets/ (lokal, tidak di-repo).
    val signingProps = Properties().apply {
        val f = rootDir.parentFile?.resolve("secrets/ria-karaoke-signing.properties")
        if (f?.exists() == true) f.inputStream().use { load(it) }
    }

    defaultConfig {
        applicationId = "com.riacaya.karaoke"
        minSdk = 26
        targetSdk = 35
        versionCode = 37
        versionName = "2026.12.09.70"
    }

    signingConfigs {
        create("release") {
            val store = signingProps.getProperty("storeFile")
            if (store != null) {
                storeFile = rootDir.parentFile?.resolve(store)
                storePassword = signingProps.getProperty("storePassword")
                keyAlias = signingProps.getProperty("keyAlias")
                keyPassword = signingProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("org.java-websocket:Java-WebSocket:1.5.7")
}













