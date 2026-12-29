# O7FC — EA FC 27 Android Companion Project

مشروع Android Studio جاهز للـ Build كـ **APK** باستخدام **Kotlin + WebView + WorkManager + Foreground Service**.

## خطوات بناء ملف الـ APK
1. فك الضغط وافتح مجلد `O7FC_Android_Project` داخل **Android Studio** (Ladybug أو أحدث) مع JDK 17.
2. انتظر حتى ينتهي **Gradle Sync**.
3. من القائمة العلوية اختر: `Build > Build Bundle(s) / APK(s) > Build APK(s)`.
4. ستجد ملف `app-debug.apk` جاهز للتثبيت على موبايلك الأندرويد داخل `app/build/outputs/apk/debug/`.

## التبويبات المدمجة
- **SBC:** محرك أرخص تركيبة + Cost-Waste Guard + Auto-Grind & Recycle Loop + مؤشر أمان الساعة.
- **Gallery:** زرار Auto-Sweep للأندية والدوريات والأيقونات والـ Rarities وحساب Bonus Tags للـ Grade/Regrade.
- **Coins:** ملخص السوق اليومي التلقائي (WorkManager)، مخطط الكوينز، خريطة أسعار الـ Fodder، وحاسبة ضريبة EA (5%).
- **Guard:** حماية الأساسيين، سقف الريتنج، وضع PiP وOLED Black Saver.
- **Config:** تعديل `selectors.json` مباشرة من داخل التطبيق دون إعادة بناء الـ APK.
