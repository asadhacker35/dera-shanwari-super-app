# Keep Firebase & OkHttp reflection targets
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.shanwari.admin.models.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
