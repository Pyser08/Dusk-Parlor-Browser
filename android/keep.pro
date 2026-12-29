-keep public class app.dusk.parlor.Main { public protected *; }
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
-keepattributes *Annotation*
-dontobfuscate
-dontwarn **
# QR 읽기가 이름으로 찾는 목록. 지우면 QR을 읽지 못한다
-keepclassmembers enum * { public static **[] values(); public static ** valueOf(java.lang.String); }
