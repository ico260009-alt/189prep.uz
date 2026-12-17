<!-- QORALAMA. Ko'rib chiqish uchun. E'lon qilinmagan. [Kvadrat qavslar] ichidagi joylarni egasi yoki yurist to'ldirishi kerak. -->

# MAXFIYLIK SIYOSATI

Tahrir sanasi: [sana]

## 1. Umumiy qoidalar

1.1. Ushbu siyosat 189prep.uz platformasi (keyingi o'rinlarda **Platforma**) foydalanuvchilarining shaxsiy ma'lumotlari qanday yig'ilishi, ishlatilishi, saqlanishi va kimga berilishini tushuntiradi.

1.2. Shaxsiy ma'lumotlar operatori: [to'liq nomi yoki F.I.Sh.; STIR; manzil].

1.3. Foydalanuvchi ro'yxatdan o'tish orqali ushbu siyosat bilan tanishganini va ma'lumotlarining shu siyosatda ko'rsatilgan tartibda qayta ishlanishiga rozi ekanini tasdiqlaydi. [Rozilik olish shaklini yurist bilan tasdiqlang.]

## 2. Qanday ma'lumotlarni yig'amiz

**2.1. Akkaunt ma'lumotlari**
- Google orqali kirishda: elektron pochta, ism, profil rasmi havolasi.
- Telegram orqali kirishda: Telegram ID, foydalanuvchi nomi (username), ism, profil rasmi havolasi.

**2.2. Profil ma'lumotlari.** Foydalanuvchi o'zi kiritadigan ma'lumotlar: to'liq ism, telefon raqami, maqsad qilingan OTM, maqsad ball, imtihon sanasi.

**2.3. O'quv ma'lumotlari:**
- test sessiyalari, javoblar, ballar, natijalar;
- saqlangan savollar va ularga yozilgan izohlar;
- savollardagi xatolar haqidagi xabarlar;
- AI esse tekshiruvi uchun yuborilgan esse matnlari.

**2.4. Obuna ma'lumotlari:** ta'rif, obuna tugash sanasi, to'lovlar haqidagi yozuvlar (summa, muddat, holat). Platforma bank kartasi ma'lumotlarini yig'maydi va saqlamaydi, chunki to'lov Platformadan tashqarida amalga oshiriladi (Ofertaning 4-bo'limiga qarang). To'lov bo'yicha Telegram yozishmalari Telegram xizmatida saqlanadi.

**2.5. Xavfsizlik va texnik ma'lumotlar:**
- kirish urinishlari jurnali: IP manzil, brauzer ma'lumoti (user agent), vaqt, natija;
- oxirgi faollik vaqti (Platformada "onlayn" holatini aniqlash uchun);
- server va hosting provayderining texnik jurnallari.

**2.6. Brauzerda saqlanadigan ma'lumotlar (localStorage):**
- tizimga kirish sessiyasi;
- interfeys tili va mavzusi;
- tugallanmagan imtihon javoblarining vaqtinchalik nusxasi;
- AI ustoz suhbatlari tarixi;
- natijalar tahlilining keshi.

Bu ma'lumotlar foydalanuvchining qurilmasida saqlanadi. [Platforma reklama yoki tahlil (analytics) cookie fayllaridan foydalanmaydi: tasdiqlang.]

## 3. Ma'lumotlardan foydalanish maqsadlari

- Akkauntni yaratish va tizimga kirishni ta'minlash.
- Testlarni o'tkazish, natijalarni hisoblash va ko'rsatish.
- Pro obunasini qo'lda faollashtirish va muddatini boshqarish.
- AI xizmatlarini ko'rsatish (4-bo'lim).
- Xavfsizlik: ruxsatsiz kirish va suiiste'mollikning oldini olish.
- Foydalanuvchi murojaatlariga javob berish.
- [Yangiliklar yoki aksiyalar haqida xabar yuborish: amalda qilinadimi? Agar qilinmasa, bu bandni olib tashlang.]

## 4. Uchinchi tomon xizmatlari

Platforma quyidagi xizmatlardan foydalanadi. Ular ma'lumotlarni Platforma nomidan, ko'rsatilgan maqsadda qayta ishlaydi.

| Xizmat | Vazifasi | Qanday ma'lumot uzatiladi |
|---|---|---|
| **Supabase** | Autentifikatsiya, ma'lumotlar bazasi, fayl saqlash | 2.1–2.5-bandlardagi barcha ma'lumotlar |
| **Vercel** | Sayt va server qismini joylashtirish (hosting) | So'rovlar, IP manzil, texnik jurnallar |
| **Google (Google Sign-In)** | Google akkaunti orqali kirish | Google orqali kirishda autentifikatsiya ma'lumotlari |
| **Telegram (Telegram Login)** | Telegram akkaunti orqali kirish; to'lov bo'yicha muloqot | Telegram orqali kirishda autentifikatsiya ma'lumotlari; yozishmalar |
| **Groq** (AI provayderi) | AI ustoz, AI esse tekshiruvi, natijalar tahlili | AI ustozga yozilgan xabarlar va suhbat tarixi, umumiy statistika (o'rtacha ball, testlar soni) va oxirgi xato javoblar; esse matni va mavzusi; natijalar tahlili uchun test natijalari tarixi |
| **Google Gemini** (AI provayderi) | A-Level yozma javoblarini tekshirish | Savol matni va foydalanuvchining yozma javobi |
| **Google Fonts** | Shriftlarni yuklash | IP manzil va brauzer ma'lumoti (shrift so'rovi bilan) |

4.1. AI provayderlariga foydalanuvchining ismi, elektron pochtasi yoki telefon raqami yuborilmaydi. Biroq foydalanuvchi o'zi yozgan matnda (xabar yoki esse) shaxsiy ma'lumot qoldirsa, u ham provayderga yetib boradi.

4.2. Bu xizmatlar serverlari O'zbekiston Respublikasidan tashqarida joylashgan bo'lishi mumkin. [Supabase loyihasi mintaqasini kiriting. Shaxsiy ma'lumotlarni lokalizatsiya qilish va transchegaraviy uzatish talablariga muvofiqligini yurist bilan tekshiring.]

4.3. Yuqoridagilardan tashqari, ma'lumotlar uchinchi shaxslarga faqat qonunchilikda belgilangan hollarda beriladi. Platforma shaxsiy ma'lumotlarni sotmaydi.

## 5. Ma'lumotlarga kirish huquqi

Platforma administratorlari xizmat ko'rsatish va xavfsizlik maqsadida quyidagilarni ko'ra oladi:
- foydalanuvchi profili;
- obuna holati;
- test natijalari;
- kirish urinishlari jurnali;
- oxirgi faollik vaqti.

Boshqa foydalanuvchilar sizning shaxsiy ma'lumotlaringizni ko'ra olmaydi. Platformadagi umumiy "onlayn" hisoblagich faqat sonni ko'rsatadi.

## 6. Saqlash muddati

[Saqlash muddatlarini belgilang. Hozircha muddatlar belgilanmagan va ma'lumotlar avtomatik o'chirilmaydi. Quyidagilar uchun alohida belgilang:
- akkaunt va o'quv ma'lumotlari;
- kirish urinishlari jurnali;
- to'lov yozuvlari;
- akkaunt o'chirilgandan keyin.]

## 7. Ma'lumotlarni himoya qilish

- Ma'lumotlar shifrlangan ulanish (HTTPS) orqali uzatiladi.
- Ma'lumotlar bazasida har bir foydalanuvchi faqat o'z ma'lumotlarini ko'ra oladi.
- To'g'ri javoblar va xizmat kalitlari foydalanuvchi brauzeriga berilmaydi.

## 8. Foydalanuvchi huquqlari

Foydalanuvchi quyidagilarga haqli:
- o'z ma'lumotlari haqida ma'lumot olish;
- profil ma'lumotlarini Platformada o'zgartirish;
- ma'lumotlarni tuzatish yoki akkaunt va ma'lumotlarni o'chirishni so'rash;
- rozilikni qaytarib olish.

So'rovlar 10-bo'limdagi aloqa ma'lumotlari orqali yuboriladi. [Javob berish muddatini belgilang.] Platformada akkauntni o'zi o'chirish funksiyasi hozircha yo'q: o'chirish so'rov asosida bajariladi.

## 9. O'zgartirishlar

Siyosatga o'zgartirish kiritilganda yangi tahrir Platformada e'lon qilinadi. [Muhim o'zgarishlar haqida qanday xabar berilishini belgilang.]

## 10. Aloqa

- Telegram: @maxmuraliyev
- Telefon: +998 77 224 31 41
- [Elektron pochta, agar mavjud bo'lsa]
