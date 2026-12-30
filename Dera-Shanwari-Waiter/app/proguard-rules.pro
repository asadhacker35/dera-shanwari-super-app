# ProGuard / R8 rules for Dera Shanwari Waiter
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.derashanwari.waiter.data.model.** { *; }
-keepclassmembers class com.derashanwari.waiter.data.model.** { *; }

# Keep BuildConfig fields
-keep class com.derashanwari.waiter.BuildConfig { *; }

# OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# WorkManager
-keep class com.derashanwari.waiter.sync.** { *; }

# Firebase
-keep class com.google.firebase.** { *; }
-dontwarn com.google.firebase.**
