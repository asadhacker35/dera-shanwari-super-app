# ProGuard rules for Dera Shanwari Counter
-keepattributes *Annotation*
-keepclassmembers class * {
    @androidx.annotation.Keep *;
}
-keep class com.derashanwari.counter.data.model.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
