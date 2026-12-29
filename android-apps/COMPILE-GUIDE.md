# Dera Shanwari Android Compile Guide

Zahid hukum 29 Dec 2026: APK Muse nahi banayega, compile Zahid khud karega.
Ye guide sirf tareeqa hai. Neeche wali command yahan sirf likhi hain, chalayi nahi gayi.

## Code kahan rakha hai

Asal native Android source chaar alag folder mein hai, `source/` ke andar:

| App | Folder | Package (applicationId) |
|---|---|---|
| Admin | `source/Dera-Shanwari-Admin` | `com.shanwari.admin` |
| Counter | `source/Dera-Shanwari-Counter` | `com.derashanwari.counter` |
| Waiter | `source/Dera-Shanwari-Waiter` | `com.derashanwari.waiter` |
| Rider | `source/Dera-Shanwari-Rider` | `com.shanwari.rider` |

Har folder apna poora Gradle project hai: `settings.gradle`, `build.gradle`,
`gradlew`, `gradlew.bat`, aur `app/` ke andar Java code
(`app/src/main/java/...`), screen layout (`app/src/main/res/layout/`),
rang aur likhai (`app/src/main/res/values/`, Urdu `values-ur/`).

`source/android-apps/` wala folder native code nahi hai, woh Capacitor shell
ka plan hai (sirf `capacitor.config.json` aur README). Compile native
chaaron folder se hoga, `android-apps/` se nahi.

Web portal code `source/src/` mein hai, woh Android compile mein nahi jata.

Har app ka structure screenshot jaisa hai:

```
<app folder>/
  README.md
  build.gradle, settings.gradle, gradle.properties, gradlew, gradlew.bat
  app/
    build.gradle
    google-services.json          (Admin mein Zahid khud lagayega)
    google-services.json.example  (placeholder namuna)
    module.toml                   (module pehchan, asal config build.gradle)
    proguard-rules.pro
    src/main/
      AndroidManifest.xml
      java/<package path>/        (maslan com/shanwari/rider)
      res/                        (layout, values, values-ur, drawable)
    src/test/                     (unit test)
```

`build outputs` source mein nahi hota, woh compile ke baad
`app/build/outputs/` mein khud banta hai, is liye khali folder nahi banaya.

## Android Studio se har app kaise khule

1. Android Studio kholo, **Open** dabao.
2. Upar wali table se aik folder chuno, maslan `source/Dera-Shanwari-Counter`.
   Poora `source/` folder mat kholo, sirf app wala folder kholo.
3. Gradle Sync khatam hone do. Pehli dafa internet lazmi hai, Gradle aur
   library download hongi.
4. JDK 17 rakho: Settings, Build Tools, Gradle, Gradle JDK mein JDK 17 chuno
   (Android Studio ka apna bundled JDK bhi chalega agar woh 17 ya upar hai).
5. Upar run wali jagah `app` module chuno, phone USB se lagao ya emulator
   chuno, phir Run dabao.
6. Baqi teen app ke liye bhi yahi tareeqa hai, har app alag project khulega.

compileSdk 35, targetSdk 35, minSdk 24 hai. Android SDK 35 Android Studio
ke SDK Manager se install karna hoga agar pehle se nahi hai.

## google-services.json kahan lage

Har app mein file yahan hoti hai: `<app folder>/app/google-services.json`
maslan `source/Dera-Shanwari-Admin/app/google-services.json`.

- Counter, Waiter aur Rider mein file pehle se maujood hai. Admin mein asal
  file nahi hai, sirf `app/google-services.json.example` placeholder hai.
  Zahid khud Firebase Console se Admin app (`com.shanwari.admin`) ki asal
  `google-services.json` download karke `Dera-Shanwari-Admin/app/` mein
  rakhega, SHA fingerprint bhi Zahid khud lagayega. Muse asal file ya
  fingerprint nahi banayega.
- Compile se pehle check kar lo ke file ke andar apni app ka package naam
  maujood hai. Package match na ho to Firebase Console se us app ki nayi
  `google-services.json` download karke `app/` mein purani par rakh do.
- File na ho to build rukta nahi, sirf warning aati hai, lekin FCM
  notification nahi chalegi. `app/build.gradle` mein ye bandobast pehle se hai.
- Har app mein `app/google-services.json.example` sirf namuna hai, us mein
  REPLACE wale placeholder hain, asal secret nahi. Asal file hamesha
  `app/google-services.json` wali jagah par lagegi.

## API address kahan badle

Abhi chaaron mein preview wala address likha hai
(`ais-pre-...run.app`). Asal production address tay ho to neeche wali jagah
badlo, chaaron mein aik hi address rakho:

| App | File | Field |
|---|---|---|
| Admin | `Dera-Shanwari-Admin/app/build.gradle` | `DEFAULT_API_BASE_URL` |
| Counter | `Dera-Shanwari-Counter/app/build.gradle` | `API_BASE_URL` |
| Waiter | `Dera-Shanwari-Waiter/app/build.gradle` | `API_BASE_URL` |
| Rider | `Dera-Shanwari-Rider/app/build.gradle` | `DEFAULT_API_BASE_URL` |

Rider mein aik aur jagah bhi wahi address hai:
`Dera-Shanwari-Rider/app/src/main/java/com/shanwari/rider/RiderApp.java`
mein `DEFAULT_API_BASE_URL`. Woh bhi saath badlo, warna Rider purane
address par jayega.

Address ke aakhir mein `/` mat lagao. Address badal kar dobara compile
karna hoga. Admin aur Rider mein app ke andar Settings se bhi address
badla ja sakta hai, woh phone par mehfooz ho jata hai aur build wale
address se upar rehta hai, is liye test ke waqt purana saved address
dhoka de sakta hai, app data clear karke check karo.

## Compile command (sirf likhi hai, chalayi nahi)

Har app ke folder ke andar ja kar, Windows par:

```
gradlew.bat :app:assembleDebug
```

Mac ya Linux par:

```
./gradlew :app:assembleDebug
```

APK yahan banta hai: `app/build/outputs/apk/debug/app-debug.apk`

Unit test chalane ki command bhi yahi hai, compile ke saath:

```
gradlew.bat :app:testDebugUnitTest
```

Release (Play Store) build ke liye apni keystore aur signing lazmi hogi,
woh is guide mein nahi hai aur keystore kisi ko bhejni nahi hai.

## Compile ke baad phone par lazmi check

Ye sab asal phone par check kiye baghair pakka nahi mana jayega:

1. Pehli login par loading aaye, phir app band karke dobara kholo to
   seedha khule, loading par na atke.
2. Airplane mode mein app khule, purana data dikhe, order ya status
   badlo to pending dikhe, network aate hi khud sync ho jaye, duplicate na bane.
3. Counter par naya order, Rider par assign, Admin par status ki
   notification band screen par aaye, tafseel lock screen par na dikhe.
4. Counter table screen par sirf teen bare button hon: ADD ITEM,
   PRINT BILL, CLEAR TABLE.
5. Waiter app mein Print Bill kahin na ho, sirf Kitchen Ticket (KOT) ho.
6. Total sale sirf Admin mein dikhe. Rider ko sirf baqi COD dikhe,
   total sale kabhi na dikhe.
7. Phone ki zaban Urdu karne par app ki likhai Urdu script mein aaye.
   29 Dec 9.5 round mein layout, Java setText/Toast aur dialog/hint ki
   English likhai string resource mein chali gayi hai, English aur Urdu
   dono. Sirf save hone wala data aur na-maloom server status English
   shakal mein reh sakta hai. Asal Urdu phone par shakal NOT VERIFIED hai.
8. Rider assign: Admin doc id wale rider ko bhi order dikhe, delivered
   ke baad order ghayab na ho.
