# Ordering ka aik sach, Dera Shanwari

- Login aur menu catalog: Firebase Auth aur Firestore menu.
- Chal raha order, table, print, payment record: Supabase operational database asal malik hai jab server configured ho. Firestore order copy sirf mirror hai, asal nahi.
- Server configured na ho to order client fallback par nahi jayega, saaf error milega. Client price kabhi qabool nahi, catalog na mile to order rukega.
- Har order unique clientOrderId/idempotencyKey se aik dafa banta hai, dobara bhejne par wahi order milta hai, duplicate nahi.
- Add item price server catalog se, Rs 0 band.
- Print bill backend claim ke baghair nahi, aik bill version aik dafa.
- Complete ya clear record sirf Admin, Counter Waiter Kitchen Rider ko total sale aur purana payment record nahi.
- Offline POS IndexedDB cache, network aate hi automatic sync Admin ko, duplicate idempotency se band.
- Migration 0009 aur 0010 file hain, live chalana Zahid ki haan aur staging test ke baad hai.
