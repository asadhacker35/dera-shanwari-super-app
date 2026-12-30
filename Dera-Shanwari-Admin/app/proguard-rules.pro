# Keep BuildConfig and data models
-keep class com.derashanwari.admin.BuildConfig { *; }
-keep class com.derashanwari.admin.data.models.** { *; }

# Firebase / OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-keepattributes Signature
-keepattributes *Annotation*
