# Keep Room entities, DAOs, and WorkManager workers
-keep class com.shanwari.rider.data.local.** { *; }
-keep class com.shanwari.rider.sync.** { *; }
-keep class com.shanwari.rider.models.** { *; }
-keepattributes Signature
-keepattributes *Annotation*
-dontwarn okhttp3.**
-dontwarn okio.**
