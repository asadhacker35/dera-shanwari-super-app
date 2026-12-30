# Keep Firebase models and Firestore serialization safe
-keepattributes *Annotation*
-keepattributes Signature
-keepclassmembers class com.derashanwari.rider.data.model.** { *; }
-keepclassmembers class com.derashanwari.rider.data.local.** { *; }

# OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# Coroutines
-dontwarn kotlinx.coroutines.**
