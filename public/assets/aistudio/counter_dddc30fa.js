/* =========================================================
   DERA SHANWARI — COUNTER POS (PRODUCTION)
   - Dine-In / Takeaway / Delivery switcher (no WA button)
   - Counter orders go to Admin only (not Preparing queue)
   - Offline print queue with 1-hour timer + wake/resume sync
   - Per-table 50px horizontal bump bars (no Bump All)
   ========================================================= */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  signOut,
  deleteUser
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  initializeFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const FIREBASE_CONFIG = {
  projectId: 'gen-lang-client-0720723059',
  appId: '1:1062585678016:web:0287b16466c046ec4a1525',
  apiKey: 'AIzaSyA-iOJ7Sx0pENh5EKh3gPSYEnibjIGVdnA',
  authDomain: 'gen-lang-client-0720723059.firebaseapp.com',
  storageBucket: 'gen-lang-client-0720723059.firebasestorage.app',
  messagingSenderId: '1062585678016'
};
const FIRESTORE_DB_ID = 'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693';
const IMG_BASE = 'https://botline-media.s3.ap-southeast-1.amazonaws.com/13f22484-af5c-4bed-bb19-f452fd39b8c9/inventory/';

const STORAGE_KEYS = {
  DAILY_COUNTS: 'dera_counter_daily_counts_v7',
  SYNC_QUEUE: 'dera_counter_offline_queue_v7',
  MENU_CACHE: 'dera_counter_menu_cache_v7',
  TABLES_CACHE: 'dera_counter_tables_cache_v7',
  WAITER: 'dera_waiter_name_v1',
  THEME: 'dera_theme_mode_v1',
  PAPER: 'dera_paper_width_v1',
  PRINT_MODE: 'dera_print_mode_v1'
};

const DEFAULT_TABLES = [
  { id: 'table_1', code: 'T1', zone: 'Hall', seats: 4 },
  { id: 'table_2', code: 'T2', zone: 'Hall', seats: 4 },
  { id: 'table_3', code: 'T3', zone: 'Hall', seats: 4 },
  { id: 'table_4', code: 'T4', zone: 'Hall', seats: 4 },
  { id: 'table_5', code: 'T5', zone: 'Hall', seats: 6 },
  { id: 'table_6', code: 'T6', zone: 'Hall', seats: 6 },
  { id: 'table_7', code: 'T7', zone: '2nd Floor', seats: 4 },
  { id: 'table_8', code: 'T8', zone: '2nd Floor', seats: 4 },
  { id: 'table_9', code: 'T9', zone: '2nd Floor', seats: 4 },
  { id: 'table_10', code: 'T10', zone: '2nd Floor', seats: 4 }
];

const RAW_MENU = [
  ["78cbedb4-b818-4499-9ad2-ba9f0886be50","Deals","Deal 1",1930,"4afc0044-652e-45a3-a5ce-e9ac9190837e.png"],
  ["edfcf4d9-8271-46a9-8aa6-223535c3d940","Deals","Deal 2",2300,"fb7a7c49-653f-4f2c-a2a7-0a3f35f9f46a.png"],
  ["9c3ddd03-1ff5-4e7a-84e4-f82c08c8b2c0","Deals","Family Deal",3150,"864cd7a3-def2-4b25-bc2b-866da3b29f7b.png"],
  ["68ceaab8-a7c9-4529-922c-f399cbf3a035","Deals","Mid Night Deal",2800,"8aad8fc5-2b52-4b7c-82a3-0078e10ef190.png"],
  ["0f8b8d26-afb1-431d-87fe-32629b6ccd51","Deals","Evening Deal",1450,"3995df48-ae5d-4f6d-b8ee-8ee2bf7bb7e2.png"],
  ["71a5215a-da09-41e4-bdd4-77351dbff654","Deals","Student Deal",1000,"77903dcc-0d27-4e71-bd3c-15edee5f570a.png"],
  ["150e5e86-2dec-4e23-a0d5-54986cb9d124","Bar B Q","Leg Piece",400,"1fbad481-ddd6-4f95-bb65-f7829354080b.png"],
  ["c8f82ce6-5866-44ff-9972-cb5119a0d7d4","Bar B Q","Chest Piece",450,"4e54c62a-4015-41ba-bb8e-733f4731ddd4.png"],
  ["2f379d99-2ccd-4471-8ed7-bad06e134899","Bar B Q","Chicken Tikka Boti",170,"390dc1ce-d6e2-4d30-aad3-902c7643a24a.png"],
  ["912c8e4f-6694-4f5c-af1a-a97003ecf4eb","Bar B Q","Malai Boti",240,"40741c1b-4074-488e-b809-ccbfdab13af7.png"],
  ["94fa7dfd-e72f-46e6-991e-86647b45843a","Bar B Q","Chicken Kabab",170,"a3c0f51e-c1e8-40ce-86df-0bd2def08470.png"],
  ["09b0946c-60bf-4d41-a0f2-94a0c1940828","Bar B Q","Beef Kabab",900,"e8b0b17c-fd6e-41a8-86c4-e77f9eed8f61.png"],
  ["ea1cc4f2-5dd4-440c-b20c-cea089be57eb","Bar B Q","Reshmi Kabab",1000,"206cb609-0764-4618-a274-23f10712cf34.png"],
  ["2eb81b9a-2e0a-4f3f-851a-6a5e767e85f6","Chicken Karahi","Chicken Karahi",1000,"869593e7-89e4-4fce-a09a-17e598526672.png"],
  ["56f463fa-d8ba-447d-89b7-18a4351324dd","Chicken Karahi","Chicken Achari Karahi",1050,"695caafc-f7d6-4ee7-a484-349f35007f7c.png"],
  ["672ae722-4391-4666-af51-634be2dfd4c8","Chicken Karahi","Chicken Black Pepper Karahi",1070,"73a646e0-f651-4908-a399-6bfb8649c187.png"],
  ["f7052b13-a104-43f3-820a-1b6557feb8b1","Chicken Karahi","Chicken White Karahi",1150,"33f5205c-b36d-413a-96c8-9cbc202d9caa.png"],
  ["fbba1b67-12b3-4b21-abd6-76ce5a4fba49","Chicken Karahi","Shanwari Special Chicken Karahi",1170,"4cae38f6-440a-4df1-9c4e-934c4622bc2a.png"],
  ["48b9de9d-6614-4ab7-bf91-51633ed2f2b7","Chicken Karahi","Chicken Malai Boti Karahi",1200,"fac5a968-57fb-49cb-900c-e09d7385b533.png"],
  ["7638944d-73ba-45e5-a2d6-ee5198060a66","Chicken Karahi","Chicken Tikka Karahi",800,"134d1215-ec4a-4123-8658-b013d5894350.png"],
  ["8a15ee3a-5821-494a-a425-aaa9b65b20f4","Chicken Karahi","Chicken Kabab Karahi",800,"4f69ca91-6d92-404c-80ae-2be2ddb93d5d.png"],
  ["49b191cc-f9c9-42a0-8976-01b73b8c8512","Mutton Karahi","Mutton Sada Karahi",2100,"4b4fd4f7-df66-4496-afa7-36d3eba0d379.png"],
  ["c8a2c62d-1d9f-4071-be39-c3b9e5f7ab5c","Mutton Karahi","Mutton Achari Karahi",2150,"fd3e9846-5f0b-4566-a5e4-0c017594e7bf.png"],
  ["25e3967c-e86a-44e4-b39d-d4f0545c4681","Mutton Karahi","Mutton Black Pepper Karahi",2150,"118a47cb-b12a-48c2-991d-d819f1cc2c82.png"],
  ["d46304b9-927f-44bf-8342-bb6bff0bac1e","Mutton Karahi","Mutton Peshawari Karahi",2150,"04117cbf-bffa-4f09-aaf7-7bfb8445211e.png"],
  ["39915ea8-6d26-44d2-98b0-aba98604a7c3","Mutton Karahi","Mutton White Karahi",2250,"cda2dcaa-214a-4c52-9414-36b2f18e064e.png"],
  ["ca7fe268-d783-42ec-9394-a20c2747f9d5","Mutton Karahi","Mutton Zaitoon Karahi",2300,"2c5fb187-eafe-4fca-91b2-c4b78bf61300.png"],
  ["f3f2e769-35b5-4893-b1ed-633ba748bbff","Mutton Karahi","Shanwari Special Mutton Karahi",2350,"bce6caf8-b183-4726-b909-dfb554bd1ee7.png"],
  ["f5c866eb-cfd2-478e-bb96-656493747b6f","Mutton Karahi","Mutton Namkeen Karahi",2100,"b22718c7-9d6c-4562-a204-1feab6ffcf48.png"],
  ["95ca9352-3e75-457c-b107-f510a4292482","Mutton Karahi","Dera Special Mutton Khana",2300,"84ec48b6-b3b0-4702-9302-30b017612629.png"],
  ["3ac112d9-80a8-4aad-bb1f-a38fa810e580","Beef Karahi","Beef Sada Karahi",1150,"b58b6af1-c0db-49e8-ae86-750c4ea233e9.png"],
  ["1340a11e-e495-4dad-91e2-6cdac55c0eef","Beef Karahi","Beef Achari Karahi",1170,"65b5ee2b-fdc5-4423-890b-f9b36b501664.png"],
  ["8930694a-6e37-4836-b1ce-a819281b6315","Beef Karahi","Beef Black Pepper Karahi",1250,"b34fc29a-cf32-4f23-849b-8597271c5c86.png"],
  ["06ee7bfb-6ccd-4e4d-a385-615108d0ca44","Beef Karahi","Special Shanwari Beef Karahi",1250,"9c44e329-969b-41dc-957c-7362bad28817.png"],
  ["12739d89-8918-40f2-8660-556cb033c340","Beef Karahi","Beef White Karahi",1300,"5c296cea-ca9d-479c-8d43-4c90e22f66a4.png"],
  ["e1a994b5-97b1-4d50-adc0-0b3c163cfa84","Beef Karahi","Beef Zaitoon Karahi",1350,"3304cdf6-4d8f-4e18-a9f1-edbc05512d92.png"],
  ["8ab481c7-852f-4f6f-8422-b3cce8432e13","Handi","Chicken Achari Handi",1150,"e642c1ec-41ab-4ec8-86d8-a107fa265027.png"],
  ["34db532d-092a-455e-9ea7-abac959c41a3","Handi","Chicken White Handi",1250,"871eeda4-0452-4767-b903-69c3a557ec00.png"],
  ["ce301277-6acd-41ec-b343-c7d46eee443a","Handi","Creamy Jalfrezi Handi",900,"49129a82-57f6-40c4-aa0f-ad4927be5f87.png"],
  ["dc02ef0f-d610-4e61-a3ce-3c9bc089ebf5","Daal & Sabzi","Daal Chana Sada",250,"fe4e3410-41ee-4652-b524-19de00fe18bc.png"],
  ["35fb737b-536c-4eff-9fe7-c20ba2973b96","Daal & Sabzi","Mix Sabzi",200,"a56e7456-f128-4d40-ac26-958696e97d81.png"],
  ["8ca72c61-4b47-40f3-9720-1aae1a8f9b2a","Daal & Sabzi","Daal Maash",350,"f4852480-8b5e-4367-8615-0554dcdae2da.png"],
  ["5a464221-910b-4754-8bb2-293cf9adea6a","Daal & Sabzi","Shahi Daal",600,"de0827dc-36db-4429-bbf4-aa8e33974271.png"],
  ["2afd55c7-15ad-41a6-a8fd-79293ba83198","Rice","Chicken Biryani",350,"7eb6f1c0-6011-400d-b306-3a9cecaa4b60.png"],
  ["08148960-ac58-4bce-bee7-275da1d38c04","Rice","Chicken Kabuli Pulao",650,"f30e7678-1784-4d5c-a0e8-f9a93b1091d0.png"],
  ["6e7f4fd0-8e69-447d-8877-5bf8da8949a4","Naan-Roti","Naan / Roti",20,"39f602b3-fb51-404d-b571-7089813b2a43.png"],
  ["c923ea1e-435d-4ddc-b2fc-462550dd1e03","Salad & Raita","Fresh Salad",100,"c12b858a-8237-4cc0-9695-421d4f9e270f.png"],
  ["39d4676e-7967-4d8d-8f48-297cdd92a4d6","Salad & Raita","Kachumar Salad",150,"5835d757-bff6-4f58-9ce9-ac8651cdb2d6.png"],
  ["6cb6083d-a06b-422a-8234-a4e0f573ba74","Salad & Raita","Russian Salad",400,"3c15a23f-f1bd-4e3e-8ffc-374423a1e25d.png"],
  ["081f6064-1a4a-43d4-bccd-e6245f2831ed","Salad & Raita","Raita",60,"7b3fd033-da4c-4e29-b463-7c3ce299a38f.png"],
  ["1202852f-f8ea-4069-a29e-cd7770cce29b","Pizza","Chicken Supreme Pizza",550,"3e3ed5e5-fa86-4a02-96a8-3b612da55f0d.png"],
  ["61ff22ac-7d50-445a-8925-6522f47cd558","Pizza","Chicken Fajita Pizza",550,"a21ca80b-5b6d-4f00-a634-e966f55b2f2d.png"],
  ["e8ceaa49-8991-4e4a-a293-01eb26c2c5b3","Pizza","Chicken Bar B.Q Pizza",550,"d03ae756-0734-47e7-9b3f-b4b540d67eee.png"],
  ["252dd32e-6fa9-4865-83d6-370dc0b14585","Pizza","Achari Pizza",550,"972152f6-7934-419d-a0cd-3a04048931c8.png"],
  ["b0f465ca-403e-49d8-b67c-503928c8e7ae","Pizza","Chicken Tikka Pizza",550,"3632cce0-16cd-4f45-b367-3ba374b87dbe.png"],
  ["4d7b0ff8-f0eb-4721-981b-44ef2bee79c2","Pizza","Cheese Lovers Pizza",550,"e3578770-91a7-45a6-bdf3-7b0d9c3aaf53.png"],
  ["087c0f18-2960-470a-bed1-a32180ad7d3e","Pizza","Vegetarian Pizza",550,"fc2c51a4-4826-4d35-b610-7add46048851.png"],
  ["09681d7e-971b-4b1a-96a1-66cda9a3da76","Pizza","Hot & Spicy Pizza",550,"f9999dd2-b6a1-404a-ba5f-81149e0ca65d.png"],
  ["4a4f1621-2219-47f2-83c1-19facf2a4548","Special Pizza","Kabab Crust Pizza",1250,"96cb981d-bb22-4597-b720-a17e3652716e.png"],
  ["3e140029-a0f7-49b0-9d38-ca074f7e7153","Special Pizza","Stuff Crust Pizza",1250,"1b23e212-86d8-4f39-a5b1-93566e13eefe.png"],
  ["a179c544-3fa1-4615-96a3-baaf11f0dacc","Special Pizza","Crown Crust Pizza",1250,"3f81c8dc-1029-4856-a566-ccba2e0155ef.png"],
  ["a86132d1-1f6d-480d-895a-0ebe2168f4d6","Special Pizza","Stuff Crust Kabab Pizza",1250,"e190cc63-73c4-48c2-8cb3-99db8040cefd.png"],
  ["c2014444-120f-4f8b-8bb6-30bc91f5079b","Special Pizza","Malai Botti Pizza",1250,"6c5372a7-c821-4bd0-8fca-e3f2dc79f60f.png"],
  ["7ec43adb-b709-4742-8978-844dd47db7ca","Special Pizza","Extra Topping",100,"cde5292d-22cb-46a2-a792-8d4484fa7e1c.png"],
  ["628fbfec-ee0d-4804-a5b9-c5331c1d8ab0","Burgers","Zinger Burger",380,"7b808cb2-c1ba-43ec-a862-4cc649f04db6.png"],
  ["7fbe11b9-646c-4b07-b452-eb6c36e83467","Burgers","Zinger with Cheese",430,"c022db6a-67d9-437e-950b-228dbcf8aec1.png"],
  ["47a9a93f-6877-442d-8101-3ce6ffcd03af","Burgers","Chicken Petty Burger",300,"74dc0d1b-2a46-41aa-8529-12aa95c93bae.png"],
  ["10564386-7112-4d77-966b-4dc97b512822","Burgers","Chicken Burger with Cheese",330,"56250f44-854e-4131-887d-f70cd0422159.png"],
  ["12b03816-440f-4577-a0f5-5ba0d977ef6f","Burgers","Tower Burger",450,"c251ee0f-1965-4c21-9066-04006f16d52f.png"],
  ["a3ca3de4-aaf3-4255-bb80-8c9ccd9739de","Burgers","Double Decker Burger",550,"c6d23f71-443b-4f90-bddd-41caf6ea04aa.png"],
  ["a0a0cb9c-b239-4708-aa2f-7822d1797390","Rolls & Shawarma","Chicken Paratha Roll",240,"10e24d62-5be7-4424-9541-0f393a25c4cf.png"],
  ["4293bd3c-f774-4c13-90aa-d3bf49a491a2","Rolls & Shawarma","Chicken Cheese Paratha Roll",290,"6e61ccbd-1ba3-47d0-bb85-8a5ca35bcd7f.png"],
  ["c105b7a5-7285-4630-9033-c456f4e5d598","Rolls & Shawarma","Zinger Paratha Roll",350,"2a25a866-805f-4074-8edd-1a6e358a749b.png"],
  ["e5d9f860-56eb-4bac-8f8b-c9a9efd17571","Rolls & Shawarma","Zinger Cheese Paratha Roll",390,"1adb7af6-67cc-4660-8dc8-81b9f4c48ef7.png"],
  ["14108232-ac0c-429d-b07f-965d0dc00ca2","Rolls & Shawarma","Chicken Shawarma",200,"a13c1b7c-9001-449f-b76a-6537b3db1011.png"],
  ["444a9069-cbe5-4f74-9d14-d1adab9134a6","Rolls & Shawarma","Chicken Cheese Shawarma",250,"52a6b62f-64b8-467f-a0fa-f9fd68a8a478.png"],
  ["97a785e4-603b-49e1-a90c-c3ebd966e1b2","Rolls & Shawarma","Zinger Shawarma",320,"bdc8c46e-9e58-419c-bd8a-1377df95c135.png"],
  ["8d970237-78bb-4b4a-96ac-490a9feb643a","Rolls & Shawarma","Zinger Cheese Shawarma",370,"613eb19f-f547-42f2-90b8-1bafef093eee.png"],
  ["ab5f92ba-ed6b-4f4f-8e9a-3fea4134cc8d","Wings & Fries","B.B.Q Wings (6)",350,"711844da-7fba-42cb-bedc-02db54b3dadc.png"],
  ["44dd7165-d20b-4600-b2b9-04d7297127d5","Wings & Fries","Hot Wings (6)",350,"453b4e06-a420-42de-83ac-9fa96413abe4.png"],
  ["f841c472-e57a-4f8b-affa-cf40dc9d3949","Wings & Fries","Nuggets",350,"c31db058-bf93-469a-bbae-e1aa56c8d552.png"],
  ["4254da2c-8fe6-4bba-85c9-13f6a4801a1f","Wings & Fries","Fries",250,"3c1ffdde-3e6e-4e83-832a-1ad78c6dcc38.png"],
  ["0fcf9d8e-86d4-440a-9f83-2c6f06552d4c","Wings & Fries","Loaded Fries",650,"05aca9b6-d8ae-40fb-a9f4-35af4c3b2e86.png"],
  ["20442745-f3fb-49a6-bba0-5ff81cb4ea06","Pasta","Dera Special Pasta",800,"8ac37ba1-44a5-40b8-8c38-29c221ccb038.png"],
  ["1498a666-1250-41f5-9d25-1fea2a090e75","Pasta","Crunchy Pasta",700,"0009e25e-4466-4196-9e4a-51dff9d77df0.webp"],
  ["05119725-572d-41e1-9242-d0aa07a2b528","Sweets","Kheer Special",300,"a8c5bdaf-dc98-43d4-9cda-e58cf1c33a44.png"],
  ["89651f8e-6fc8-487e-ac3a-e26986767268","Sweets","Gajar Halwa",400,"812ee795-ba07-45e8-a951-3bb45b7c7a8c.png"],
  ["efb7651c-5a2f-4611-a6ff-b711ed0e90e2","Chai","Karak Chai",70,"c9613b9b-d964-4f93-9ea5-bc30795d483b.png"],
  ["70cd5906-9ce4-4d0e-ae28-ca554f88d8b4","Chai","Gur Wali Chai",80,"ccea1024-72cb-4706-b720-398bf5276f0f.png"],
  ["46f586f7-2eed-4c87-88c1-2f61deb4f0e7","Chai","Doodh Patti",100,"888a0928-1765-4e97-a836-47540583157c.png"],
  ["a6153491-4bb0-4bc3-9c25-b8a23b7be9af","Chai","Dera Special Chai",150,"277443a8-1797-4ba1-adb8-7e82236eb2ea.png"],
  ["36f69a48-bda7-4d34-8efd-53532b386c0a","Drinks","Cold Drinks & Water",60,"b876d884-1708-4859-911d-27e805036c3a.png",[
    ["var_water_small","Mineral Water Small (500ml)",60],
    ["var_water_large","Mineral Water Large (1.5 Liter)",120],
    ["var_pepsi_300","Pepsi Regular (300ml)",100],
    ["var_pepsi_500","Pepsi 500ml",140],
    ["var_pepsi_1l","Pepsi 1 Liter",220],
    ["var_pepsi_1_5l","Pepsi 1.5 Liter",280],
    ["var_pepsi_2_25l","Pepsi 2.25 Liter (Jumbo)",350],
    ["var_coke_300","Coca-Cola Regular (300ml)",100],
    ["var_coke_500","Coca-Cola 500ml",140],
    ["var_coke_1l","Coca-Cola 1 Liter",220],
    ["var_coke_1_5l","Coca-Cola 1.5 Liter",280],
    ["var_coke_2_25l","Coca-Cola 2.25 Liter (Jumbo)",350],
    ["var_7up_300","7Up Regular (300ml)",100],
    ["var_7up_500","7Up 500ml",140],
    ["var_7up_1l","7Up 1 Liter",220],
    ["var_7up_1_5l","7Up 1.5 Liter",280],
    ["var_7up_2_25l","7Up 2.25 Liter (Jumbo)",350],
    ["var_sprite_300","Sprite Regular (300ml)",100],
    ["var_sprite_500","Sprite 500ml",140],
    ["var_sprite_1l","Sprite 1 Liter",220],
    ["var_sprite_1_5l","Sprite 1.5 Liter",280],
    ["var_sprite_2_25l","Sprite 2.25 Liter (Jumbo)",350],
    ["var_dew_300","Mountain Dew Regular (300ml)",100],
    ["var_dew_500","Mountain Dew 500ml",140],
    ["var_dew_1l","Mountain Dew 1 Liter",220],
    ["var_dew_1_5l","Mountain Dew 1.5 Liter",280],
    ["var_mirinda_300","Mirinda Regular (300ml)",100],
    ["var_mirinda_1_5l","Mirinda 1.5 Liter",280],
    ["var_fanta_300","Fanta Regular (300ml)",100],
    ["var_fanta_1_5l","Fanta 1.5 Liter",280],
    ["var_sting_300","Sting Energy (300ml)",120],
    ["var_sting_500","Sting Energy (500ml)",160],
    ["var_pakola_300","Pakola Ice Cream Soda (300ml)",100],
    ["var_pakola_1_5l","Pakola Ice Cream Soda (1.5 Liter)",280]
  ]]
];

function buildDefaultMenu() {
  return RAW_MENU.map((r) => ({
    id: r[0], categoryName: r[1], name: r[2], pricePkr: r[3],
    imageUrl: r[4] ? IMG_BASE + r[4] : '',
    variants: Array.isArray(r[5]) ? r[5].map((v) => ({ id: v[0], name: v[1], pricePkr: v[2] })) : null
  }));
}

let MENU_ITEMS = buildDefaultMenu();

let fbAuth = null, fbDb = null;
try {
  const fbApp = initializeApp(FIREBASE_CONFIG);
  fbAuth = getAuth(fbApp);
  fbDb = initializeFirestore(fbApp, { experimentalForceLongPolling: true, ignoreUndefinedProperties: true }, FIRESTORE_DB_ID);
} catch (err) { console.warn('Firebase init:', err); }

const state = {
  user: null,
  approvalProfile: null,
  selectedCategory: 'All Menu',
  searchQuery: '',
  cart: [],
  orderType: 'Dine-In',
  posPayStatus: 'unpaid',
  selectedTableId: null,
  guests: 2,
  tablesMap: {},
  allOrders: [], // Online/active pipeline orders only
  onlineRiders: [],
  offlineQueue: [], // Queued counter prints/records synced hourly or on wake/online
  dailyStats: { dateKey: '', orderCount: 0, itemCounts: {} },
  ordersStageTab: 'new',
  assignTargetOrderId: null,
  bumpTargetOrderId: null,
  selectedBusyTableId: null,
  busyPaymentMethod: 'Cash',
  waiterName: 'Counter Operator',
  paperWidth: '58mm',
  printMode: 'rawbt'
};

const $ = (id) => document.getElementById(id);
function todayDateKey() { return new Date().toISOString().slice(0, 10); }
function formatPkr(amount) { return 'Rs ' + Number(amount || 0).toLocaleString('en-PK'); }
function showToast(msg) {
  const el = $('toastBanner'); if (!el) return;
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}
function normalizeTableId(rawId) {
  if (!rawId) return null;
  const s = String(rawId).trim();
  if (/^table_\d+$/i.test(s)) return s.toLowerCase();
  const m = s.match(/^t?(\d+)$/i);
  return m ? 'table_' + m[1] : null;
}
function getTableMeta(tableId) {
  const norm = normalizeTableId(tableId);
  return DEFAULT_TABLES.find((t) => t.id === norm) || { id: norm, code: norm || '', zone: 'Hall', seats: 4 };
}
function calcMinutesDiff(startIso, endIso) {
  if (!startIso || !endIso) return 0;
  return Math.max(0, Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000));
}

function normalizeItemsList(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((it) => ({
    key: it.key || it.itemId || it.id || it.name,
    itemId: it.itemId || it.id || it.name,
    name: it.name || 'Item',
    variantName: it.variantName || '',
    unitPrice: Number(it.unitPrice ?? it.pricePkr ?? 0),
    qty: Number(it.qty ?? it.quantity ?? 1)
  }));
}

function saveTablesCache() {
  try { localStorage.setItem(STORAGE_KEYS.TABLES_CACHE, JSON.stringify(state.tablesMap)); } catch (e) {}
}

function loadLocalState() {
  try {
    const cachedMenu = JSON.parse(localStorage.getItem(STORAGE_KEYS.MENU_CACHE) || 'null');
    if (Array.isArray(cachedMenu) && cachedMenu.length > 0) MENU_ITEMS = cachedMenu;
    const cachedTables = JSON.parse(localStorage.getItem(STORAGE_KEYS.TABLES_CACHE) || 'null');
    if (cachedTables && typeof cachedTables === 'object') state.tablesMap = cachedTables;
    const savedCounts = JSON.parse(localStorage.getItem(STORAGE_KEYS.DAILY_COUNTS) || 'null');
    const tk = todayDateKey();
    state.dailyStats = savedCounts && savedCounts.dateKey === tk ? savedCounts : { dateKey: tk, orderCount: 0, itemCounts: {} };
    const savedQueue = JSON.parse(localStorage.getItem(STORAGE_KEYS.SYNC_QUEUE) || '[]');
    if (Array.isArray(savedQueue)) state.offlineQueue = savedQueue;
    const w = localStorage.getItem(STORAGE_KEYS.WAITER); if (w) state.waiterName = w;
    const p = localStorage.getItem(STORAGE_KEYS.PAPER); if (p === '58mm' || p === '80mm') state.paperWidth = p;
    const pm = localStorage.getItem(STORAGE_KEYS.PRINT_MODE); if (pm === 'rawbt' || pm === 'browser') state.printMode = pm;
    const th = localStorage.getItem(STORAGE_KEYS.THEME);
    if (th === 'light' || th === 'dark') { document.documentElement.classList.toggle('dark', th === 'dark'); document.documentElement.dataset.theme = th; }
  } catch (e) {}
}

function saveDailyCounts() { try { localStorage.setItem(STORAGE_KEYS.DAILY_COUNTS, JSON.stringify(state.dailyStats)); } catch (e) {} }
function saveOfflineQueue() { try { localStorage.setItem(STORAGE_KEYS.SYNC_QUEUE, JSON.stringify(state.offlineQueue)); } catch (e) {} }

function recordOrderInDailyCounts(items, incrementOrderCount) {
  const tk = todayDateKey();
  if (state.dailyStats.dateKey !== tk) state.dailyStats = { dateKey: tk, orderCount: 0, itemCounts: {} };
  if (incrementOrderCount) state.dailyStats.orderCount += 1;
  items.forEach((it) => {
    const label = it.variantName ? `${it.name} (${it.variantName})` : it.name;
    state.dailyStats.itemCounts[label] = (state.dailyStats.itemCounts[label] || 0) + Number(it.qty || it.quantity || 1);
  });
  saveDailyCounts();
}

// ---------------- OFFLINE QUEUE + HOURLY / WAKE AUTO-SYNC ----------------
function enqueueAdminSync(task) {
  state.offlineQueue.push({ ...task, queuedAt: new Date().toISOString() });
  saveOfflineQueue();
  updateQueueBadge();
  if (navigator.onLine && fbDb && state.approvalProfile?.status === 'approved') {
    flushOfflineQueue('instant');
  }
}

function updateQueueBadge() {
  const cnt = state.offlineQueue.length;
  const badge = $('queueSyncBadge');
  if (badge) {
    badge.textContent = `${cnt} Queued`;
    badge.classList.toggle('hidden', cnt === 0);
  }
  if ($('statQueuedSync')) $('statQueuedSync').textContent = String(cnt);
}

let isFlushingQueue = false;
async function flushOfflineQueue(source = 'auto') {
  if (isFlushingQueue || !fbDb || !navigator.onLine || !state.offlineQueue.length) return;
  if (state.approvalProfile?.status !== 'approved') return;
  isFlushingQueue = true;

  const remaining = [];
  let syncedCount = 0;

  for (const job of state.offlineQueue) {
    try {
      if (job.type === 'setDoc') {
        await setDoc(doc(fbDb, job.col, job.id), job.data, { merge: true });
      } else if (job.type === 'updateDoc') {
        await updateDoc(doc(fbDb, job.col, job.id), job.data);
      }
      syncedCount += 1;
    } catch (e) {
      remaining.push(job);
    }
  }

  state.offlineQueue = remaining;
  saveOfflineQueue();
  updateQueueBadge();
  isFlushingQueue = false;

  if (syncedCount > 0) {
    showToast(`Synced ${syncedCount} record(s) to Admin (${source})`);
  }
}

function setupHourlyAndWakeSyncDetector() {
  setInterval(() => flushOfflineQueue('1h-timer'), 60 * 60 * 1000);
  window.addEventListener('online', () => {
    $('syncStatusDot').className = 'sync-dot online';
    flushOfflineQueue('online');
  });
  window.addEventListener('offline', () => {
    $('syncStatusDot').className = 'sync-dot offline';
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') flushOfflineQueue('screen-wake');
  });
  window.addEventListener('focus', () => flushOfflineQueue('app-focus'));
}

// ---------------- RAWBT ESC/POS PRINT ----------------
function toCleanAscii(str) {
  return String(str || '').replace(/[•·]/g, '-').replace(/[×]/g, 'x').replace(/[—–]/g, '-').replace(/[^\x20-\x7E]/g, '').trim();
}
function padAsciiLine(left, right, width) {
  const l = toCleanAscii(left), r = toCleanAscii(right);
  const clipped = l.slice(0, Math.max(4, width - r.length - 1));
  return clipped + ' '.repeat(Math.max(1, width - clipped.length - r.length)) + r;
}
function encodeBase64Ascii(str) {
  let bin = '';
  for (let i = 0; i < str.length; i++) {
    bin += String.fromCharCode(str.charCodeAt(i) & 0xff);
  }
  return btoa(bin);
}
function buildCleanEscPosReceipt(order, slipType) {
  const w = state.paperWidth === '80mm' ? 42 : 32;
  const sep = '-'.repeat(w), eqSep = '='.repeat(w);
  const ESC = '\x1B', GS = '\x1D';
  const INIT = ESC + '@', ALIGN_CENTER = ESC + 'a\x01', ALIGN_LEFT = ESC + 'a\x00';
  const BOLD_ON = ESC + 'E\x01', BOLD_OFF = ESC + 'E\x00', SIZE_NORMAL = GS + '!\x00', SIZE_TALL = GS + '!\x01';
  const CUT_FEED = '\n\n\n' + GS + 'V\x42\x00';
  const meta = order.tableId ? getTableMeta(order.tableId) : null;
  const whereLine = order.orderType === 'Dine-In'
    ? `Table: ${meta ? meta.code : order.tableId} | Guests: ${order.guests || 2}`
    : `Type: ${toCleanAscii(order.orderType)}`;
  const timeStr = order.timeStr || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const items = normalizeItemsList(order.items);
  const totalAmount = Number(order.totalAmount ?? order.totalPkr ?? items.reduce((s, x) => s + x.qty * x.unitPrice, 0));

  let out = INIT;
  if (slipType === 'kitchen') {
    out += ALIGN_CENTER + BOLD_ON + SIZE_TALL + '*** KITCHEN PARCHI ***\n' + SIZE_NORMAL + 'DERA SHANWARI\n' + BOLD_OFF;
    out += ALIGN_LEFT + sep + '\n' + BOLD_ON + padAsciiLine(`Order #${order.orderNumber || 'TBL'}`, timeStr, w) + '\n' + toCleanAscii(whereLine) + '\n' + BOLD_OFF;
    if (order.customerName) out += `Name: ${toCleanAscii(order.customerName)}\n`;
    if (order.customerPhone) out += `Phone: ${toCleanAscii(order.customerPhone)}\n`;
    if (order.deliveryAddress) out += `Addr: ${toCleanAscii(order.deliveryAddress)}\n`;
    if (order.note) out += BOLD_ON + `NOTE: ${toCleanAscii(order.note)}\n` + BOLD_OFF;
    out += sep + '\n' + BOLD_ON + SIZE_TALL;
    items.forEach((it) => { out += `${it.qty} x ${toCleanAscii(it.name)}${it.variantName ? ' (' + toCleanAscii(it.variantName) + ')' : ''}\n`; });
    out += SIZE_NORMAL + BOLD_OFF + sep + '\n' + CUT_FEED;
  } else {
    out += ALIGN_CENTER + BOLD_ON + SIZE_TALL + 'DERA SHANWARI\n' + SIZE_NORMAL + BOLD_OFF + 'Seeray, Mandi Bahauddin\nTel: 0343-0100786\n';
    out += ALIGN_LEFT + sep + '\n' + BOLD_ON + padAsciiLine(`Order #${order.orderNumber || 'TBL'}`, timeStr, w) + '\n' + BOLD_OFF + toCleanAscii(whereLine) + '\n';
    if (order.customerName) out += `Name: ${toCleanAscii(order.customerName)}\n`;
    if (order.customerPhone) out += `Phone: ${toCleanAscii(order.customerPhone)}\n`;
    if (order.deliveryAddress) out += `Addr: ${toCleanAscii(order.deliveryAddress)}\n`;
    out += sep + '\n';
    items.forEach((it) => { out += padAsciiLine(`${it.qty}x ${toCleanAscii(it.name)}${it.variantName ? ' (' + toCleanAscii(it.variantName) + ')' : ''}`, `Rs ${Number(it.qty) * Number(it.unitPrice)}`, w) + '\n'; });
    out += eqSep + '\n' + BOLD_ON + SIZE_TALL + padAsciiLine('TOTAL BILL', `Rs ${totalAmount.toLocaleString('en-PK')}`, w) + '\n' + SIZE_NORMAL + BOLD_OFF + eqSep + '\n' + CUT_FEED;
  }
  return out;
}

let rawbtPrintLock = false;
function triggerSlipPrint(order, slipType = 'bill') {
  if (!order) { showToast('Print ke liye order data nahi mila!'); return; }
  const escPosBytes = buildCleanEscPosReceipt(order, slipType);

  if (state.printMode === 'rawbt' && /Android/i.test(navigator.userAgent)) {
    if (rawbtPrintLock) return;
    rawbtPrintLock = true;
    try {
      const b64 = encodeBase64Ascii(escPosBytes);
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.src = `rawbt:base64,${b64}`;
      document.body.appendChild(iframe);
      setTimeout(() => {
        try { document.body.removeChild(iframe); } catch (e) {}
      }, 1500);
      window.location.href = `rawbt:base64,${b64}`;
    } catch (e) {
      const plainPreview = escPosBytes.replace(/[\x00-\x1F\x7F]/g, (ch) => (ch === '\n' ? '\n' : ''));
      const slipBox = $('printSlipContainer');
      slipBox.className = `print-only ${state.paperWidth === '80mm' ? 'paper-80mm' : ''}`;
      slipBox.innerHTML = `<pre>${plainPreview.trim()}</pre>`;
      setTimeout(() => window.print(), 100);
    } finally {
      setTimeout(() => { rawbtPrintLock = false; }, 600);
    }
    return;
  }

  const plainPreview = escPosBytes.replace(/[\x00-\x1F\x7F]/g, (ch) => (ch === '\n' ? '\n' : ''));
  const slipBox = $('printSlipContainer');
  slipBox.className = `print-only ${state.paperWidth === '80mm' ? 'paper-80mm' : ''}`;
  slipBox.innerHTML = `<pre>${plainPreview.trim()}</pre>`;
  setTimeout(() => window.print(), 120);
}

// ---------------- AUTH GATE ----------------
function updateAuthGateUI() {
  const overlay = $('authGateOverlay');
  if (!state.user) { overlay.classList.remove('hidden'); $('authStepSignIn').classList.remove('hidden'); $('authStepRequest').classList.add('hidden'); $('authStepPending').classList.add('hidden'); $('authStepRejected').classList.add('hidden'); return; }
  const prof = state.approvalProfile;
  if (!prof) { overlay.classList.remove('hidden'); $('authStepSignIn').classList.add('hidden'); $('authStepRequest').classList.remove('hidden'); $('authStepPending').classList.add('hidden'); $('authStepRejected').classList.add('hidden'); $('authUserEmail').textContent = state.user.email || 'Google Account'; if (!$('approvalNameInput').value) $('approvalNameInput').value = state.user.displayName || ''; return; }
  if (prof.status === 'approved') { overlay.classList.add('hidden'); state.waiterName = prof.name || state.user.displayName || 'Counter Operator'; try { localStorage.setItem(STORAGE_KEYS.WAITER, state.waiterName); } catch (e) {} flushOfflineQueue('auth-approved'); return; }
  overlay.classList.remove('hidden'); $('authStepSignIn').classList.add('hidden'); $('authStepRequest').classList.add('hidden');
  if (prof.status === 'rejected' || prof.status === 'suspended') { $('authStepPending').classList.add('hidden'); $('authStepRejected').classList.remove('hidden'); }
  else { $('authStepRejected').classList.add('hidden'); $('authStepPending').classList.remove('hidden'); $('pendingUserName').textContent = prof.name || state.user.displayName || 'Operator'; }
}

let unsubApproval = null, unsubTables = null, unsubOrders = null, unsubRiders = null, unsubMenu = null;
function stopRealtimeSync() { [unsubTables, unsubOrders, unsubRiders, unsubMenu].forEach((u) => { if (u) try { u(); } catch (e) {} }); unsubTables = unsubOrders = unsubRiders = unsubMenu = null; }

function startRealtimeSync() {
  if (!fbDb) return;
  if (!unsubMenu) {
    unsubMenu = onSnapshot(collection(fbDb, 'menuItems'), (snap) => {
      if (snap.empty) return;
      const map = new Map(buildDefaultMenu().map((m) => [m.id, m]));
      snap.forEach((d) => { const x = d.data() || {}; if (!x.name) return; map.set(d.id, { id: d.id, categoryName: x.categoryName || x.category || 'Specials', name: x.name, pricePkr: Number(x.pricePkr ?? x.price ?? 0), imageUrl: x.imageUrl || (x.imageFile ? IMG_BASE + x.imageFile : ''), variants: Array.isArray(x.variants) ? x.variants : null }); });
      MENU_ITEMS = Array.from(map.values());
      try { localStorage.setItem(STORAGE_KEYS.MENU_CACHE, JSON.stringify(MENU_ITEMS)); } catch (e) {}
      renderCategories(); renderMenu();
    }, () => {});
  }
  if (!unsubTables) {
    unsubTables = onSnapshot(collection(fbDb, 'tables'), (snap) => {
      $('syncStatusDot').className = 'sync-dot online';
      const nextMap = { ...state.tablesMap };
      snap.forEach((d) => {
        const normId = normalizeTableId(d.id);
        if (!normId) return;
        const remote = d.data() || {};
        const local = nextMap[normId] || {};
        const mergedItems = Array.isArray(remote.items) && remote.items.length
          ? normalizeItemsList(remote.items)
          : (remote.status === 'occupied' ? normalizeItemsList(local.items) : []);
        nextMap[normId] = {
          id: normId,
          ...local,
          ...remote,
          items: mergedItems,
          totalPkr: Number(remote.totalPkr ?? local.totalPkr ?? 0)
        };
      });
      state.tablesMap = nextMap;
      saveTablesCache();
      updateHeaderBadges(); renderBumpBars();
      if (!$('modalTables').classList.contains('hidden')) renderTablesModal();
    }, () => { $('syncStatusDot').className = 'sync-dot offline'; });
  }
  if (!unsubRiders) {
    unsubRiders = onSnapshot(collection(fbDb, 'riders'), (snap) => {
      const list = [];
      snap.forEach((d) => { const r = d.data() || {}; if (r.status === 'approved') list.push({ id: d.id, ...r }); });
      state.onlineRiders = list;
      if (!$('modalAssignRider').classList.contains('hidden')) renderAssignRiderModal();
    }, () => {});
  }
  if (!unsubOrders) {
    const qOnline = query(collection(fbDb, 'orders'), where('status', 'in', ['new', 'pending', 'accepted', 'preparing', 'ready', 'dispatched', 'picked_up', 'on_the_way', 'delivered', 'served', 'active']));
    unsubOrders = onSnapshot(qOnline, (snap) => {
      $('syncStatusDot').className = 'sync-dot online';
      const list = [];
      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const ch = String(data.channel || 'web');
        if (ch === 'counter_pos' || ch === 'local_call') return;
        const rawStatus = String(data.status || 'pending').toLowerCase();
        const isPaid = String(data.paymentStatus || '').toLowerCase() === 'paid';
        if (rawStatus === 'delivered' && isPaid) {
          enqueueAdminSync({ type: 'updateDoc', col: 'orders', id: d.id, data: { status: 'completed', completedAt: new Date().toISOString() } });
          return;
        }
        const mappedItems = normalizeItemsList(data.items);
        const totalAmount = Number(data.totalPkr ?? data.totalAmount ?? mappedItems.reduce((s, x) => s + x.qty * x.unitPrice, 0));
        const rawOt = String(data.orderType || 'Delivery');
        const normOt = rawOt.toLowerCase().includes('dine') ? 'Dine-In' : rawOt.toLowerCase().includes('take') ? 'Takeaway' : 'Delivery';
        list.push({
          id: d.id, orderNumber: data.orderNumber || d.id.slice(-4), channel: ch, orderType: normOt,
          tableId: normalizeTableId(data.tableId), guests: Number(data.guestCount ?? data.guests ?? 2),
          customerName: data.customerName || '', customerPhone: data.customerPhone || '', deliveryAddress: data.deliveryAddress || '',
          paymentMethod: data.paymentMethod || 'Cash', paymentStatus: isPaid ? 'paid' : 'unpaid',
          riderId: data.riderId || '', riderName: data.riderName || '', riderPhone: data.riderPhone || '',
          waiterName: data.serverName || data.waiterName || 'Staff', note: data.note || '',
          items: mappedItems, totalAmount, rawStatus, createdAt: data.createdAt || '', timeStr: data.timeStr || ''
        });
      });
      list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      state.allOrders = list;
      updateHeaderBadges(); renderBumpBars();
      if (!$('modalOrders').classList.contains('hidden')) renderOrdersModal();
    }, () => { $('syncStatusDot').className = 'sync-dot offline'; });
  }
}

function initAuthListener() {
  if (!fbAuth || !fbDb) { updateAuthGateUI(); return; }
  getRedirectResult(fbAuth).catch(() => {});
  onAuthStateChanged(fbAuth, async (user) => {
    state.user = user || null;
    if (unsubApproval) { unsubApproval(); unsubApproval = null; }
    if (!user) { state.approvalProfile = null; stopRealtimeSync(); updateAuthGateUI(); return; }
    try {
      const adminSnap = await getDoc(doc(fbDb, 'admins', user.uid));
      if (adminSnap.exists() && adminSnap.data().active) {
        state.approvalProfile = { uid: user.uid, name: adminSnap.data().name || user.displayName || 'Admin', status: 'approved' };
        updateAuthGateUI(); startRealtimeSync(); return;
      }
    } catch (e) {}
    unsubApproval = onSnapshot(doc(fbDb, 'waiters', user.uid), (snap) => {
      state.approvalProfile = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      updateAuthGateUI();
      if (state.approvalProfile && state.approvalProfile.status === 'approved') startRealtimeSync();
      else stopRealtimeSync();
    }, (err) => { $('authErrorMsg').textContent = err.message || 'Approval check failed.'; $('authErrorMsg').classList.remove('hidden'); });
  });
}

// ---------------- TABLE, CHANNEL & BUMP HELPERS ----------------
function getTableActiveOrder(tableId) {
  const norm = normalizeTableId(tableId);
  const onlineOrd = state.allOrders.find((o) => o.orderType === 'Dine-In' && o.tableId === norm);
  if (onlineOrd) return onlineOrd;

  const remote = state.tablesMap[norm];
  if (remote && remote.status === 'occupied') {
    const items = normalizeItemsList(remote.items);
    const totalAmount = Number(remote.totalPkr ?? items.reduce((s, x) => s + x.qty * x.unitPrice, 0));
    return {
      id: remote.activeOrderId || `tbl_${norm}`,
      orderNumber: remote.orderNumber || norm.replace('table_', 'T'),
      orderType: 'Dine-In',
      tableId: norm,
      guests: Number(remote.guestCount ?? remote.guests ?? 2),
      note: remote.note || '',
      items,
      totalAmount
    };
  }
  return null;
}

function isTableBusy(tableId) {
  const norm = normalizeTableId(tableId);
  if (getTableActiveOrder(norm)) return true;
  const remote = state.tablesMap[norm];
  return Boolean(remote && remote.status === 'occupied');
}

function classifyOrderStage(o) {
  const st = String(o.rawStatus || 'pending').toLowerCase();
  const isPaid = o.paymentStatus === 'paid';
  if (st === 'delivered' && !isPaid) return 'cod_unpaid';
  if (['dispatched', 'picked_up', 'on_the_way'].includes(st)) return 'on_way';
  if (st === 'ready') return 'ready';
  if (['preparing', 'accepted', 'active', 'served'].includes(st)) return 'preparing';
  return 'new';
}

function getStageBuckets() {
  const buckets = { new: [], preparing: [], ready: [], on_way: [], cod_unpaid: [] };
  state.allOrders.forEach((o) => {
    const stage = classifyOrderStage(o);
    if (buckets[stage]) buckets[stage].push(o);
  });
  return buckets;
}

function syncChannelInputs(mode) {
  state.orderType = mode;
  $('headerModeChip').textContent = mode;
  document.querySelectorAll('#channelSwitcherBar .channel-pill-btn').forEach((b) => b.classList.toggle('active', b.dataset.channelMode === mode));
  document.querySelectorAll('#orderTypeButtons .select-btn-3d').forEach((b) => b.classList.toggle('active', b.dataset.orderType === mode));

  const isDine = mode === 'Dine-In';
  const isDelivery = mode === 'Delivery';
  $('quickCustomerBar').classList.toggle('hidden', isDine);
  $('quickCustAddress').classList.toggle('hidden', !isDelivery);
  $('checkoutTableSection').classList.toggle('hidden', !isDine);
  $('checkoutGuestSection').classList.toggle('hidden', !isDine);
  $('checkoutCustomerSection').classList.toggle('hidden', isDine);
  $('posCustAddressInput').classList.toggle('hidden', !isDelivery);
  updateHeaderBadges();
}

function updateHeaderBadges() {
  const activeTablesCount = DEFAULT_TABLES.filter((t) => isTableBusy(t.id) || t.id === state.selectedTableId).length;
  $('badgeActiveTables').textContent = String(activeTablesCount);
  $('badgeActiveTables').className = activeTablesCount > 0 ? 'nav-corner-badge orange' : 'nav-corner-badge';
  $('btnOpenTables').classList.toggle('has-selection', activeTablesCount > 0);

  const buckets = getStageBuckets();
  const onlineTotal = buckets.new.length + buckets.preparing.length + buckets.ready.length + buckets.on_way.length + buckets.cod_unpaid.length;
  $('badgeActiveOrders').textContent = String(onlineTotal);
  $('quickOnlineCount').textContent = String(onlineTotal);

  const ctx = $('activeContextBadge');
  if (state.selectedTableId && state.orderType === 'Dine-In') {
    const meta = getTableMeta(state.selectedTableId);
    ctx.textContent = `${meta.code} • ${state.guests}G`;
    ctx.classList.remove('hidden');
  } else {
    ctx.classList.add('hidden');
  }
  updateQueueBadge();
}

function buildPerTableBumpHtml() {
  const occupiedTables = DEFAULT_TABLES.filter((t) => isTableBusy(t.id));
  if (!occupiedTables.length) return `<span class="bump-empty-pill">No active tables</span>`;
  return occupiedTables.map((t) => {
    const ord = getTableActiveOrder(t.id);
    const remote = state.tablesMap[t.id];
    const amt = ord ? formatPkr(ord.totalAmount) : (remote?.totalPkr ? formatPkr(remote.totalPkr) : '');
    return `<button type="button" class="bump-chip-btn" data-bump-table-id="${t.id}"><span>${t.code}</span> ${amt ? `<strong>${amt}</strong>` : ''} • Bump</button>`;
  }).join('');
}

function renderBumpBars() {
  const html = buildPerTableBumpHtml();
  if ($('bumpStripScroll')) $('bumpStripScroll').innerHTML = html;
  if ($('ordersBumpScroll')) $('ordersBumpScroll').innerHTML = html;
}

function openBumpForTable(tableId) {
  const normId = normalizeTableId(tableId);
  const meta = getTableMeta(normId);
  const ord = getTableActiveOrder(normId);
  state.selectedBusyTableId = normId;
  state.bumpTargetOrderId = ord ? ord.id : null;
  $('bumpModalTitle').textContent = `Bump ${meta.code}`;
  $('bumpModalSub').textContent = `${ord ? formatPkr(ord.totalAmount) : 'Active Table'} • Removed from Counter & Sent to Admin`;
  $('bumpReasonInput').value = '';
  openModal('modalBumpReason');
}

async function confirmBumpOrder() {
  const reason = $('bumpReasonInput').value.trim();
  if (!reason) { showToast('Bump ki wajah likhein!'); return; }
  const nowIso = new Date().toISOString();
  const tid = state.selectedBusyTableId;
  const ord = state.allOrders.find((o) => o.id === state.bumpTargetOrderId) || (tid ? getTableActiveOrder(tid) : null);

  if (ord && state.allOrders.some((o) => o.id === ord.id)) {
    enqueueAdminSync({ type: 'updateDoc', col: 'orders', id: ord.id, data: { status: 'bumped', bumpReason: reason, bumpedBy: state.waiterName, bumpedAt: nowIso, updatedAt: nowIso } });
    enqueueAdminSync({ type: 'setDoc', col: 'bumpedOrders', id: ord.id, data: { id: ord.id, orderNumber: ord.orderNumber, tableId: tid || '', totalPkr: ord.totalAmount, items: ord.items, reason, bumpedBy: state.waiterName, bumpedAt: nowIso } });
    state.allOrders = state.allOrders.filter((o) => o.id !== ord.id);
  } else if (tid) {
    const bumpId = `bump_${tid}_${Date.now()}`;
    enqueueAdminSync({ type: 'setDoc', col: 'bumpedOrders', id: bumpId, data: { id: bumpId, tableId: tid, reason, bumpedBy: state.waiterName, bumpedAt: nowIso } });
  }

  if (tid) {
    enqueueAdminSync({ type: 'setDoc', col: 'tables', id: tid, data: { status: 'free', activeOrderId: '', guestCount: 0, totalPkr: 0, items: [], serverName: '', updatedAt: nowIso } });
    state.tablesMap[tid] = { ...(state.tablesMap[tid] || {}), status: 'free', activeOrderId: '', guestCount: 0, totalPkr: 0, items: [] };
    saveTablesCache();
    if (state.selectedTableId === tid) state.selectedTableId = null;
  }

  state.bumpTargetOrderId = null;
  state.selectedBusyTableId = null;
  closeModal('modalBumpReason');
  closeModal('modalTableDetail');
  updateHeaderBadges(); renderBumpBars();
  if (!$('modalTables').classList.contains('hidden')) renderTablesModal();
  if (!$('modalOrders').classList.contains('hidden')) renderOrdersModal();
  showToast('Table bumped & sent to Admin!');
}

// ---------------- SUBMIT COUNTER ORDER (ADMIN ONLY, NOT PREPARING) ----------------
async function submitCounterOrder(slipType = 'kitchen') {
  if (!state.cart.length) { showToast('Pehle menu se items select karein!'); return; }
  const mode = state.orderType;
  const custName = ($('quickCustName').value || $('posCustNameInput').value || '').trim();
  const custPhone = ($('quickCustPhone').value || $('posCustPhoneInput').value || '').trim();
  const custAddress = ($('quickCustAddress').value || $('posCustAddressInput').value || '').trim();

  if (mode === 'Dine-In' && !state.selectedTableId) {
    closeModal('modalViewOrder'); renderTablesModal(); openModal('modalTables');
    showToast('Pehle Table select karein!'); return;
  }
  if (mode === 'Takeaway' && (!custName || !custPhone)) {
    showToast('Takeaway ke liye Name aur Phone likhein!'); return;
  }
  if (mode === 'Delivery' && (!custName || !custPhone || !custAddress)) {
    showToast('Delivery ke liye Name, Phone aur Address likhein!'); return;
  }

  const now = new Date();
  const isoNow = now.toISOString();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const note = $('orderNoteInput') ? $('orderNoteInput').value.trim() : '';
  const newItems = state.cart.map((c) => ({ ...c }));
  const tblMeta = mode === 'Dine-In' ? getTableMeta(state.selectedTableId) : null;

  // Merge with existing occupied table items if adding more dishes
  let mergedItems = newItems;
  if (tblMeta && isTableBusy(tblMeta.id)) {
    const existing = state.tablesMap[tblMeta.id]?.items || [];
    const map = new Map();
    normalizeItemsList(existing).forEach((it) => {
      map.set(it.key, { ...it });
    });
    newItems.forEach((it) => {
      const prev = map.get(it.key);
      if (prev) prev.qty += Number(it.qty || 1);
      else map.set(it.key, { ...it });
    });
    mergedItems = Array.from(map.values());
  }

  const newTotal = newItems.reduce((s, c) => s + c.qty * c.unitPrice, 0);
  const tableTotal = mergedItems.reduce((s, c) => s + c.qty * c.unitPrice, 0);
  const ordId = `ord_cnt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const ordNum = 101 + state.dailyStats.orderCount;

  const counterRecord = {
    id: ordId,
    orderNumber: ordNum,
    channel: mode === 'Dine-In' ? 'counter_pos' : 'local_call',
    orderType: mode === 'Dine-In' ? 'dine_in' : mode.toLowerCase(),
    status: 'admin_recorded',
    tableId: tblMeta ? tblMeta.id : '',
    tableLabel: tblMeta ? `Table ${tblMeta.code.replace('T', '')}` : '',
    guestCount: mode === 'Dine-In' ? state.guests : 1,
    customerName: custName,
    customerPhone: custPhone,
    deliveryAddress: mode === 'Delivery' ? custAddress : '',
    items: newItems.map((it) => ({ id: it.itemId, name: it.name, variantName: it.variantName || '', pricePkr: it.unitPrice, quantity: it.qty, lineTotalPkr: it.qty * it.unitPrice })),
    subtotalPkr: newTotal,
    totalPkr: newTotal,
    paymentMethod: 'Cash',
    paymentStatus: state.posPayStatus,
    serverName: state.waiterName,
    note,
    createdAt: isoNow,
    updatedAt: isoNow
  };

  recordOrderInDailyCounts(newItems, true);
  enqueueAdminSync({ type: 'setDoc', col: 'orders', id: ordId, data: counterRecord });

  if (tblMeta) {
    const tablePayload = {
      id: tblMeta.id,
      floorId: tblMeta.zone === '2nd Floor' ? 'second_floor' : 'hall',
      floorName: tblMeta.zone,
      number: tblMeta.id.replace('table_', ''),
      seats: tblMeta.seats,
      status: 'occupied',
      activeOrderId: ordId,
      orderNumber: ordNum,
      guestCount: state.guests,
      totalPkr: tableTotal,
      items: mergedItems,
      note,
      serverName: state.waiterName,
      updatedAt: isoNow
    };
    enqueueAdminSync({ type: 'setDoc', col: 'tables', id: tblMeta.id, data: tablePayload });
    state.tablesMap[tblMeta.id] = { ...(state.tablesMap[tblMeta.id] || {}), ...tablePayload };
    saveTablesCache();
  }

  const slipPayload = {
    orderNumber: ordNum, orderType: mode, tableId: tblMeta?.id || '', guests: state.guests,
    customerName: custName, customerPhone: custPhone, deliveryAddress: custAddress,
    note, items: newItems, totalAmount: newTotal, timeStr
  };

  state.cart = [];
  $('quickCustName').value = ''; $('quickCustPhone').value = ''; $('quickCustAddress').value = '';
  if ($('posCustNameInput')) $('posCustNameInput').value = '';
  if ($('posCustPhoneInput')) $('posCustPhoneInput').value = '';
  if ($('posCustAddressInput')) $('posCustAddressInput').value = '';
  if ($('orderNoteInput')) $('orderNoteInput').value = '';

  closeModal('modalViewOrder');
  renderMenu(); updateFloatingCartBar(); updateHeaderBadges(); renderBumpBars();
  if (!$('modalTables').classList.contains('hidden')) renderTablesModal();
  showToast(`${mode} printed & queued for Admin!`);
  triggerSlipPrint(slipPayload, slipType);
}

// ---------------- TABLES GRID & DETAIL ----------------
function renderTablesModal() {
  const hasCart = state.cart.length > 0;
  $('tablesGridHint').textContent = hasCart
    ? `${state.cart.reduce((s, c) => s + c.qty, 0)} cart items ready — Tap ANY table to Kitchen Print & send to Admin!`
    : 'Live Table Orders: Guests, Items & Total Bill shown on each table';

  $('tablesManagerGrid').innerHTML = DEFAULT_TABLES.map((tbl) => {
    const ord = getTableActiveOrder(tbl.id);
    const remoteTbl = state.tablesMap[tbl.id];
    const busy = isTableBusy(tbl.id);
    const guests = ord ? ord.guests : (remoteTbl?.guestCount || 0);
    const itemsArr = ord?.items?.length ? ord.items : normalizeItemsList(remoteTbl?.items);
    const itemsSummary = itemsArr.length ? itemsArr.map((i) => `${i.qty}x ${i.name}`).join(', ') : (busy ? 'Occupied Table' : 'Free table');
    const billText = ord ? formatPkr(ord.totalAmount) : (remoteTbl?.totalPkr ? formatPkr(remoteTbl.totalPkr) : 'Rs 0');

    const actionRow = hasCart
      ? `<div class="table-card-actions single"><button type="button" class="btn-3d btn-warning-3d sm" data-attach-print-table="${tbl.id}">Kitchen Print (${tbl.code})</button></div>`
      : busy
        ? `<div class="table-card-actions"><button type="button" class="btn-3d btn-warning-3d sm" data-quick-kitchen-table="${tbl.id}">Kitchen Print</button><button type="button" class="btn-3d btn-danger-3d sm" data-bump-table-id="${tbl.id}">Bump</button></div>`
        : `<div class="table-card-actions single"><button type="button" class="btn-3d btn-success-3d sm" data-select-free-table="${tbl.id}">Select ${tbl.code}</button></div>`;

    return `
      <div class="table-card-box ${busy ? 'occupied' : ''} ${state.selectedTableId === tbl.id ? 'selected-target' : ''}" data-table-card-id="${tbl.id}">
        <div class="table-card-top"><span>${tbl.code}</span><span class="table-guest-tag">${busy ? `${guests || 2} Guests` : 'FREE'}</span></div>
        <div class="table-card-meta">${tbl.zone} • ${tbl.seats} Seats</div>
        <div class="table-order-preview">${itemsSummary}</div>
        <div class="table-card-bill-row"><span>${busy ? 'Total Bill' : 'Ready'}</span><strong>${busy ? billText : '-'}</strong></div>
        ${actionRow}
      </div>`;
  }).join('');
}

function openBusyTableDetailModal(tid) {
  const normId = normalizeTableId(tid);
  state.selectedBusyTableId = normId;
  const ord = getTableActiveOrder(normId), meta = getTableMeta(normId);
  const itemsArr = ord?.items?.length ? ord.items : normalizeItemsList(state.tablesMap[normId]?.items);
  const amount = ord ? ord.totalAmount : Number(state.tablesMap[normId]?.totalPkr || 0);

  $('detailTableTitle').textContent = `Table ${meta.code}`;
  $('detailTableMeta').textContent = `${meta.zone} • ${ord?.guests || state.tablesMap[normId]?.guestCount || 2} Guests`;
  $('detailTableAmount').textContent = formatPkr(amount);
  $('detailTableItemsList').innerHTML = itemsArr.length
    ? itemsArr.map((it) => `<div class="busy-item-line"><span>${it.qty}x ${it.name}${it.variantName ? ` (${it.variantName})` : ''}</span><strong>${formatPkr(it.qty * it.unitPrice)}</strong></div>`).join('')
    : `<div class="busy-item-line"><span>Active table session</span></div>`;
  openModal('modalTableDetail');
}

async function finalizeOrderLifecycle(ord, payMethod) {
  const nowIso = new Date().toISOString();
  enqueueAdminSync({
    type: 'updateDoc', col: 'orders', id: ord.id,
    data: { status: 'completed', paymentStatus: 'paid', paymentMethod: payMethod || 'Cash', paidPkr: ord.totalAmount, completedBy: state.waiterName, completedAt: nowIso, totalDurationMinutes: calcMinutesDiff(ord.createdAt, nowIso), updatedAt: nowIso }
  });
  if (ord.riderId) {
    enqueueAdminSync({ type: 'updateDoc', col: 'riderAssignments', id: `assign_${ord.id}`, data: { status: 'completed', cashHandoverStatus: 'received_at_counter', cashConfirmedPkr: ord.totalAmount, updatedAt: nowIso } });
  }
  state.allOrders = state.allOrders.filter((o) => o.id !== ord.id);
  updateHeaderBadges(); renderBumpBars(); renderOrdersModal();
}

async function handleBusyTableMarkPaid() {
  const tid = state.selectedBusyTableId; if (!tid) return;
  const ord = getTableActiveOrder(tid), meta = getTableMeta(tid);
  if (ord && state.allOrders.some((o) => o.id === ord.id)) await finalizeOrderLifecycle(ord, state.busyPaymentMethod);
  enqueueAdminSync({ type: 'setDoc', col: 'tables', id: tid, data: { status: 'free', activeOrderId: '', guestCount: 0, totalPkr: 0, items: [], serverName: '', updatedAt: new Date().toISOString() } });
  state.tablesMap[tid] = { ...(state.tablesMap[tid] || {}), status: 'free', totalPkr: 0, items: [] };
  saveTablesCache();
  if (state.selectedTableId === tid) state.selectedTableId = null;
  state.selectedBusyTableId = null;
  closeModal('modalTableDetail'); updateHeaderBadges(); renderBumpBars(); renderTablesModal();
  showToast(`${meta.code} Paid & queued for Admin!`);
}

// ---------------- FULL-SCREEN HORIZONTAL ORDERS PIPELINE ----------------
function buildOrderCardHtml(o, stage) {
  const itemsStr = o.items.map((i) => `${i.qty}x ${i.name}`).join(', ');
  const isPaid = o.paymentStatus === 'paid';
  let btns = '';
  if (stage === 'new') btns = `<button type="button" class="btn-3d btn-warning-3d sm full-w" data-stage-accept="${o.id}">Accept &amp; Kitchen</button>`;
  else if (stage === 'preparing') btns = `<button type="button" class="btn-3d btn-success-3d sm full-w" data-stage-ready="${o.id}">Mark Ready</button>`;
  else if (stage === 'ready') btns = o.orderType === 'Delivery'
    ? `<button type="button" class="btn-3d btn-primary-3d sm full-w" data-open-assign-rider="${o.id}">Assign Rider ${!isPaid ? '(COD)' : '(Paid)'}</button>`
    : `<button type="button" class="btn-3d btn-success-3d sm full-w" data-stage-finish="${o.id}">Handover &amp; Paid</button>`;
  else if (stage === 'on_way') btns = `<div class="pill-btn-grid cols-2"><button type="button" class="btn-3d btn-info-3d sm" data-track-rider-ord="${o.id}">Track GPS</button>${!isPaid ? `<button type="button" class="btn-3d btn-warning-3d sm" data-mark-delivered-cod="${o.id}">Delivered (COD)</button>` : `<button type="button" class="btn-3d btn-success-3d sm" data-stage-finish="${o.id}">Done</button>`}</div>`;
  else if (stage === 'cod_unpaid') btns = `<button type="button" class="btn-3d btn-success-3d sm full-w" data-cod-collect-finish="${o.id}">Cash Received &amp; Complete</button>`;

  return `<article class="order-card-3d ${stage === 'cod_unpaid' ? 'cod-pending-card' : ''}"><div class="order-card-head"><div><span class="order-id-tag">#${o.orderNumber} • ${formatPkr(o.totalAmount)}</span><div class="order-meta-line">${o.customerName || o.orderType} • ${o.customerPhone || ''}</div></div><span class="${isPaid ? 'badge-pill-success' : 'badge-pill-warning'}">${isPaid ? 'PAID' : 'COD UNPAID'}</span></div><div class="order-items-summary">${itemsStr}</div>${btns}</article>`;
}

function renderOrdersModal() {
  const buckets = getStageBuckets();
  const c = { new: buckets.new.length, preparing: buckets.preparing.length, ready: buckets.ready.length, on_way: buckets.on_way.length, cod_unpaid: buckets.cod_unpaid.length };
  $('cntStageNew').textContent = String(c.new); $('cntStagePreparing').textContent = String(c.preparing); $('cntStageReady').textContent = String(c.ready); $('cntStageOnWay').textContent = String(c.on_way); $('cntStageCod').textContent = String(c.cod_unpaid);
  $('paneCntNew').textContent = String(c.new); $('paneCntPreparing').textContent = String(c.preparing); $('paneCntReady').textContent = String(c.ready); $('paneCntOnWay').textContent = String(c.on_way); $('paneCntCod').textContent = String(c.cod_unpaid);
  document.querySelectorAll('#ordersStageTabs .stage-tab-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.stageTab === state.ordersStageTab));
  const fill = (id, list, stage, msg) => { $(id).innerHTML = list.length ? list.map((o) => buildOrderCardHtml(o, stage)).join('') : `<div class="empty-state-3d"><h3>Clear</h3><p>${msg}</p></div>`; };
  fill('listStageNew', buckets.new, 'new', 'No new online orders');
  fill('listStagePreparing', buckets.preparing, 'preparing', 'Nothing in kitchen');
  fill('listStageReady', buckets.ready, 'ready', 'No ready orders');
  fill('listStageOnWay', buckets.on_way, 'on_way', 'No rider dispatches');
  fill('listStageCod', buckets.cod_unpaid, 'cod_unpaid', 'No pending COD cash');
  const entries = Object.entries(state.dailyStats.itemCounts || {}).sort((a, b) => b[1] - a[1]);
  $('listStageItems').innerHTML = entries.length ? entries.map(([name, cnt]) => `<div class="order-card-3d" style="display:flex;justify-content:space-between;"><strong>${name}</strong><span class="badge-pill-primary">${cnt}x</span></div>`).join('') : `<div class="empty-state-3d"><h3>No items sold today</h3></div>`;
  renderBumpBars();
}

function renderAssignRiderModal() {
  $('onlineRidersListContainer').innerHTML = state.onlineRiders.length
    ? state.onlineRiders.map((r) => `<div class="order-card-3d" style="display:flex;justify-content:space-between;align-items:center;"><div><strong>${r.name || 'Rider'}</strong><div class="order-meta-line">${r.phone || ''}</div></div><button type="button" class="btn-3d btn-primary-3d sm" data-confirm-rider-id="${r.id}">Assign</button></div>`).join('')
    : `<div class="empty-state-3d"><h3>No Riders Available</h3></div>`;
}

async function assignRiderToOrder(riderId) {
  const ord = state.allOrders.find((o) => o.id === state.assignTargetOrderId);
  const rider = state.onlineRiders.find((r) => r.id === riderId);
  if (!ord || !rider) return;
  const nowIso = new Date().toISOString();
  enqueueAdminSync({ type: 'setDoc', col: 'riderAssignments', id: `assign_${ord.id}`, data: { id: `assign_${ord.id}`, orderId: ord.id, orderNumber: ord.orderNumber, riderId: rider.id, riderName: rider.name || 'Rider', riderPhone: rider.phone || '', customerName: ord.customerName || 'Customer', customerPhone: ord.customerPhone || '', deliveryAddress: ord.deliveryAddress || '', totalPkr: ord.totalAmount, status: 'assigned', assignedAt: nowIso } });
  enqueueAdminSync({ type: 'updateDoc', col: 'orders', id: ord.id, data: { riderId: rider.id, riderName: rider.name || 'Rider', status: 'dispatched', dispatchedAt: nowIso } });
  closeModal('modalAssignRider'); state.ordersStageTab = 'on_way'; renderOrdersModal();
  const pane = document.querySelector(`#ordersSwipeTrack [data-pane="on_way"]`);
  if (pane) pane.scrollIntoView({ behavior: 'smooth', inline: 'start' });
}

// ---------------- MENU & CART ----------------
function renderCategories() {
  const seen = new Set(['All Menu']), cats = ['All Menu'];
  MENU_ITEMS.forEach((it) => { if (it.categoryName && !seen.has(it.categoryName)) { seen.add(it.categoryName); cats.push(it.categoryName); } });
  $('categoryStrip').innerHTML = cats.map((c) => `<button type="button" class="cat-pill-3d ${state.selectedCategory === c ? 'active' : ''}" data-category="${c}">${c}</button>`).join('');
}
function getItemCartQty(itemId) { return state.cart.filter((c) => c.itemId === itemId).reduce((s, c) => s + c.qty, 0); }
function renderMenu() {
  const grid = $('menuGrid'), empty = $('emptyMenuState'), q = state.searchQuery.trim().toLowerCase();
  const filtered = MENU_ITEMS.filter((item) => (state.selectedCategory === 'All Menu' || item.categoryName === state.selectedCategory) && (!q || item.name.toLowerCase().includes(q) || item.categoryName.toLowerCase().includes(q)));
  if (!filtered.length) { grid.innerHTML = ''; empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  const fallbackSvg = `<svg class="food-fallback-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 15h18"/><path d="M5 15a7 7 0 0 1 14 0"/></svg>`;
  grid.innerHTML = filtered.map((item) => {
    const qty = getItemCartQty(item.id), hasVar = Array.isArray(item.variants) && item.variants.length > 0;
    const media = item.imageUrl ? `<img src="${item.imageUrl}" alt="${item.name}" loading="lazy" onerror="this.outerHTML='${fallbackSvg.replace(/"/g, '&quot;')}'" />` : fallbackSvg;
    const action = qty > 0 && !hasVar ? `<div class="stepper-3d"><button type="button" class="stepper-btn" data-dec-item="${item.id}">-</button><span class="stepper-val">${qty}</span><button type="button" class="stepper-btn" data-inc-item="${item.id}">+</button></div>` : `<button type="button" class="btn-add-3d" data-add-item="${item.id}">+</button>`;
    return `<article class="food-card-3d ${qty > 0 ? 'in-cart' : ''}"><div class="food-media" data-add-item="${item.id}">${media}${qty > 0 ? `<span class="cart-qty-corner">${qty}x</span>` : ''}${hasVar ? `<span class="variant-chip">${item.variants.length} options</span>` : ''}</div><div class="food-body"><div><h3 class="food-title">${item.name}</h3><p class="food-cat-tag">${item.categoryName}</p></div><div class="food-footer"><span class="food-price">${hasVar ? 'From ' : ''}${formatPkr(item.pricePkr)}</span>${action}</div></div></article>`;
  }).join('');
}
function addToCart(item, variant) {
  const key = variant ? `${item.id}__${variant.id}` : item.id, unitPrice = variant ? Number(variant.pricePkr) : Number(item.pricePkr), variantName = variant ? variant.name : '';
  const existing = state.cart.find((c) => c.key === key);
  if (existing) existing.qty += 1; else state.cart.push({ key, itemId: item.id, name: item.name, variantName, unitPrice, qty: 1 });
  renderMenu(); updateFloatingCartBar();
}
function handleAddMenuItem(itemId) {
  const item = MENU_ITEMS.find((m) => m.id === itemId); if (!item) return;
  if (Array.isArray(item.variants) && item.variants.length > 0) {
    $('variantModalTitle').textContent = item.name;
    $('variantOptionsList').innerHTML = item.variants.map((v) => `<button type="button" class="variant-option-btn" data-pick-variant="${v.id}" data-parent-item="${item.id}"><span>${v.name}</span><span>${formatPkr(v.pricePkr)}</span></button>`).join('');
    openModal('modalVariants'); return;
  }
  addToCart(item, null);
}
function changeSimpleItemQty(itemId, delta) {
  const idx = state.cart.findIndex((c) => c.itemId === itemId); if (idx === -1) return;
  state.cart[idx].qty += delta; if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
  renderMenu(); updateFloatingCartBar();
}
function getCartTotals() { return { totalQty: state.cart.reduce((s, c) => s + c.qty, 0), totalAmount: state.cart.reduce((s, c) => s + c.qty * c.unitPrice, 0) }; }
function updateFloatingCartBar() {
  const bar = $('floatingCartBar'), { totalQty, totalAmount } = getCartTotals();
  if (!totalQty) { bar.classList.add('hidden'); updateHeaderBadges(); return; }
  bar.classList.remove('hidden');
  $('cartItemCountBadge').textContent = `${totalQty} Items`; $('cartTotalText').textContent = formatPkr(totalAmount);
  $('btnOneClickKitchen').textContent = state.orderType === 'Dine-In' && state.selectedTableId ? `Kitchen (${getTableMeta(state.selectedTableId).code})` : `Kitchen (${state.orderType})`;
  updateHeaderBadges();
}
function renderViewOrderModal() {
  const { totalAmount } = getCartTotals();
  $('cartItemsContainer').innerHTML = !state.cart.length ? `<p class="modal-sub">Cart is empty.</p>`
    : state.cart.map((row, idx) => `<div class="cart-row"><div class="cart-row-info"><p class="cart-row-name">${row.name}</p><p class="cart-row-sub">${row.variantName ? row.variantName + ' • ' : ''}${formatPkr(row.unitPrice)}</p></div><div class="stepper-3d"><button type="button" class="stepper-btn" data-cart-dec="${idx}">-</button><span class="stepper-val">${row.qty}</span><button type="button" class="stepper-btn" data-cart-inc="${idx}">+</button></div></div>`).join('');
  $('checkoutTableButtons').innerHTML = DEFAULT_TABLES.map((tbl) => `<button type="button" class="tbl-pill-btn ${isTableBusy(tbl.id) ? 'occupied' : ''} ${state.selectedTableId === tbl.id ? 'selected' : ''}" data-select-table="${tbl.id}">${tbl.code}<span>${isTableBusy(tbl.id) ? 'Busy' : 'Free'}</span></button>`).join('');
  $('selectedGuestLabel').textContent = `${state.guests} Guests`;
  document.querySelectorAll('#guestButtons .select-btn-3d').forEach((b) => { const v = b.dataset.guests; b.classList.toggle('active', v === 'custom' ? state.guests > 6 : Number(v) === state.guests); });
  $('checkoutGrandTotal').textContent = formatPkr(totalAmount);
  syncChannelInputs(state.orderType);
}

function renderProfileModal() {
  $('profileDisplayName').textContent = state.waiterName; $('waiterNameInput').value = state.waiterName;
  $('statTotalOrders').textContent = String(state.dailyStats.orderCount || 0);
  $('statQueuedSync').textContent = String(state.offlineQueue.length);
}
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }

// ---------------- EVENTS ----------------
function bindEvents() {
  $('btnGoogleSignIn').addEventListener('click', async () => { if (!fbAuth) return; const p = new GoogleAuthProvider(); try { await signInWithPopup(fbAuth, p); } catch (e) { signInWithRedirect(fbAuth, p).catch(() => {}); } });
  $('btnSendApproval').addEventListener('click', async () => {
    if (!fbDb || !state.user) return;
    const name = $('approvalNameInput').value.trim(), phone = $('approvalPhoneInput').value.trim();
    if (!name || !phone) return;
    await setDoc(doc(fbDb, 'waiters', state.user.uid), { id: state.user.uid, uid: state.user.uid, email: state.user.email || '', name, phone, role: 'counter', status: 'pending', createdAt: new Date().toISOString() }, { merge: true });
    showToast('Approval request sent!');
  });
  ['btnGateSignOut1', 'btnGateSignOut2', 'btnGateSignOut3', 'btnProfileSignOut'].forEach((id) => { if ($(id)) $(id).addEventListener('click', async () => { stopRealtimeSync(); if (fbAuth) await signOut(fbAuth).catch(() => {}); state.user = null; state.approvalProfile = null; updateAuthGateUI(); }); });
  $('btnDeleteAccount').addEventListener('click', async () => {
    if (!window.confirm('Delete account permanently?')) return;
    if (fbDb && state.user) await deleteDoc(doc(fbDb, 'waiters', state.user.uid)).catch(() => {});
    if (fbAuth && fbAuth.currentUser) await deleteUser(fbAuth.currentUser).catch(() => {});
    state.user = null; state.approvalProfile = null; updateAuthGateUI();
  });

  // Channel Switcher (Dine-In / Takeaway / Delivery)
  $('channelSwitcherBar').addEventListener('click', (e) => { const b = e.target.closest('[data-channel-mode]'); if (b) syncChannelInputs(b.dataset.channelMode); });
  $('orderTypeButtons').addEventListener('click', (e) => { const b = e.target.closest('[data-order-type]'); if (b) syncChannelInputs(b.dataset.orderType); });

  // Per-table Bump Strip (Home & Orders)
  const onBumpClick = (e) => { const b = e.target.closest('[data-bump-table-id]'); if (b) openBumpForTable(b.dataset.bumpTableId); };
  $('bumpStripScroll').addEventListener('click', onBumpClick);
  $('ordersBumpScroll').addEventListener('click', onBumpClick);
  $('bumpQuickReasons').addEventListener('click', (e) => { const b = e.target.closest('[data-bump-preset]'); if (b) $('bumpReasonInput').value = b.dataset.bumpPreset; });
  $('btnConfirmBump').addEventListener('click', confirmBumpOrder);
  $('btnBusyBumpOrder').addEventListener('click', () => { if (state.selectedBusyTableId) openBumpForTable(state.selectedBusyTableId); });

  // Top T Section & Tables Grid
  $('btnOpenTables').addEventListener('click', () => { renderTablesModal(); openModal('modalTables'); });
  $('tablesManagerGrid').addEventListener('click', (e) => {
    const attachBtn = e.target.closest('[data-attach-print-table]'); if (attachBtn) { e.stopPropagation(); state.selectedTableId = attachBtn.dataset.attachPrintTable; syncChannelInputs('Dine-In'); submitCounterOrder('kitchen'); return; }
    const kBtn = e.target.closest('[data-quick-kitchen-table]'); if (kBtn) { e.stopPropagation(); const ord = getTableActiveOrder(kBtn.dataset.quickKitchenTable); if (ord) triggerSlipPrint(ord, 'kitchen'); return; }
    const bBtn = e.target.closest('[data-bump-table-id]'); if (bBtn) { e.stopPropagation(); openBumpForTable(bBtn.dataset.bumpTableId); return; }
    const sBtn = e.target.closest('[data-select-free-table]'); if (sBtn) { e.stopPropagation(); state.selectedTableId = sBtn.dataset.selectFreeTable; syncChannelInputs('Dine-In'); closeModal('modalTables'); showToast(`${getTableMeta(state.selectedTableId).code} Selected`); return; }

    // Clicking an occupied table card opens its bill & ordered dishes modal
    const card = e.target.closest('[data-table-card-id]');
    if (card && isTableBusy(card.dataset.tableCardId)) {
      openBusyTableDetailModal(card.dataset.tableCardId);
    }
  });

  // One-click kitchen & checkout
  $('btnOneClickKitchen').addEventListener('click', () => submitCounterOrder('kitchen'));
  $('btnSendKitchenPrint').addEventListener('click', () => submitCounterOrder('kitchen'));
  $('btnPrintAndSaveOrder').addEventListener('click', () => submitCounterOrder('bill'));

  $('busyPaymentButtons').addEventListener('click', (e) => { const b = e.target.closest('[data-busy-payment]'); if (!b) return; state.busyPaymentMethod = b.dataset.busyPayment; document.querySelectorAll('#busyPaymentButtons .select-btn-3d').forEach((x) => x.classList.toggle('active', x === b)); });
  $('btnBusyAddItems').addEventListener('click', () => { state.selectedTableId = state.selectedBusyTableId; syncChannelInputs('Dine-In'); closeModal('modalTableDetail'); closeModal('modalTables'); });
  $('btnBusyKitchenPrint').addEventListener('click', () => { const ord = state.selectedBusyTableId && getTableActiveOrder(state.selectedBusyTableId); if (ord) triggerSlipPrint(ord, 'kitchen'); });
  $('btnBusyMarkPaid').addEventListener('click', handleBusyTableMarkPaid);

  // Orders Pipeline
  const openOrders = () => { renderOrdersModal(); openModal('modalOrders'); };
  $('btnOpenOrders').addEventListener('click', openOrders);
  $('btnQuickOnlineBar').addEventListener('click', openOrders);
  $('ordersStageTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-stage-tab]'); if (!b) return;
    state.ordersStageTab = b.dataset.stageTab;
    document.querySelectorAll('#ordersStageTabs .stage-tab-btn').forEach((x) => x.classList.toggle('active', x === b));
    const pane = document.querySelector(`#ordersSwipeTrack [data-pane="${state.ordersStageTab}"]`);
    if (pane) pane.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  });
  $('ordersSwipeTrack').addEventListener('click', async (e) => {
    const acc = e.target.closest('[data-stage-accept]'); if (acc) { const o = state.allOrders.find((x) => x.id === acc.dataset.stageAccept); if (o) { o.rawStatus = 'preparing'; enqueueAdminSync({ type: 'updateDoc', col: 'orders', id: o.id, data: { status: 'preparing' } }); triggerSlipPrint(o, 'kitchen'); renderOrdersModal(); } return; }
    const rdy = e.target.closest('[data-stage-ready]'); if (rdy) { const o = state.allOrders.find((x) => x.id === rdy.dataset.stageReady); if (o) { o.rawStatus = 'ready'; enqueueAdminSync({ type: 'updateDoc', col: 'orders', id: o.id, data: { status: 'ready', readyAt: new Date().toISOString() } }); renderOrdersModal(); } return; }
    const asg = e.target.closest('[data-open-assign-rider]'); if (asg) { state.assignTargetOrderId = asg.dataset.openAssignRider; renderAssignRiderModal(); openModal('modalAssignRider'); return; }
    const codDeliv = e.target.closest('[data-mark-delivered-cod]'); if (codDeliv) { const o = state.allOrders.find((x) => x.id === codDeliv.dataset.markDeliveredCod); if (o) { o.rawStatus = 'delivered'; enqueueAdminSync({ type: 'updateDoc', col: 'orders', id: o.id, data: { status: 'delivered', codCollectionStatus: 'pending_collection', deliveredAt: new Date().toISOString() } }); renderOrdersModal(); showToast('Delivered! Pending Cash Collection'); } return; }
    const fin = e.target.closest('[data-stage-finish]'); if (fin) { const o = state.allOrders.find((x) => x.id === fin.dataset.stageFinish); if (o) await finalizeOrderLifecycle(o, o.paymentMethod || 'Cash'); return; }
    const cod = e.target.closest('[data-cod-collect-finish]'); if (cod) { const o = state.allOrders.find((x) => x.id === cod.dataset.codCollectFinish); if (o) { await finalizeOrderLifecycle(o, 'Cash'); showToast('Cash Received -> Admin only!'); } }
  });
  $('onlineRidersListContainer').addEventListener('click', (e) => { const b = e.target.closest('[data-confirm-rider-id]'); if (b) assignRiderToOrder(b.dataset.confirmRiderId); });

  // Profile & Modals
  $('btnOpenProfile').addEventListener('click', () => { renderProfileModal(); openModal('modalProfile'); });
  $('btnSyncNow').addEventListener('click', () => flushOfflineQueue('manual'));
  document.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.closeModal)));
  document.querySelectorAll('.modal-backdrop').forEach((bd) => bd.addEventListener('click', (e) => { if (e.target === bd) bd.classList.add('hidden'); }));

  const si = $('menuSearchInput'), cb = $('btnClearSearch');
  si.addEventListener('input', () => { state.searchQuery = si.value; cb.classList.toggle('hidden', !state.searchQuery); renderMenu(); });
  cb.addEventListener('click', () => { state.searchQuery = ''; si.value = ''; cb.classList.add('hidden'); renderMenu(); });
  $('categoryStrip').addEventListener('click', (e) => { const b = e.target.closest('[data-category]'); if (b) { state.selectedCategory = b.dataset.category; renderCategories(); renderMenu(); } });
  $('menuGrid').addEventListener('click', (e) => {
    const dec = e.target.closest('[data-dec-item]'); if (dec) { e.stopPropagation(); changeSimpleItemQty(dec.dataset.decItem, -1); return; }
    const inc = e.target.closest('[data-inc-item]'); if (inc) { e.stopPropagation(); changeSimpleItemQty(inc.dataset.incItem, 1); return; }
    const add = e.target.closest('[data-add-item]'); if (add) handleAddMenuItem(add.dataset.addItem);
  });
  $('variantOptionsList').addEventListener('click', (e) => { const b = e.target.closest('[data-pick-variant]'); if (!b) return; const item = MENU_ITEMS.find((m) => m.id === b.dataset.parentItem); const v = item?.variants?.find((x) => x.id === b.dataset.pickVariant); if (item && v) { addToCart(item, v); closeModal('modalVariants'); } });

  $('btnViewOrder').addEventListener('click', () => { renderViewOrderModal(); openModal('modalViewOrder'); });
  $('cartItemsContainer').addEventListener('click', (e) => {
    const dec = e.target.closest('[data-cart-dec]'); if (dec) { const i = Number(dec.dataset.cartDec); state.cart[i].qty -= 1; if (state.cart[i].qty <= 0) state.cart.splice(i, 1); renderViewOrderModal(); renderMenu(); updateFloatingCartBar(); return; }
    const inc = e.target.closest('[data-cart-inc]'); if (inc) { state.cart[Number(inc.dataset.cartInc)].qty += 1; renderViewOrderModal(); renderMenu(); updateFloatingCartBar(); }
  });
  $('btnClearCart').addEventListener('click', () => { state.cart = []; renderViewOrderModal(); renderMenu(); updateFloatingCartBar(); closeModal('modalViewOrder'); });
  $('checkoutTableButtons').addEventListener('click', (e) => { const b = e.target.closest('[data-select-table]'); if (!b) return; state.selectedTableId = b.dataset.selectTable; updateHeaderBadges(); renderViewOrderModal(); });
  $('guestButtons').addEventListener('click', (e) => { const b = e.target.closest('[data-guests]'); if (!b) return; if (b.dataset.guests === 'custom') { $('customGuestWrap').classList.remove('hidden'); $('customGuestInput').focus(); } else { $('customGuestWrap').classList.add('hidden'); state.guests = Number(b.dataset.guests); updateHeaderBadges(); renderViewOrderModal(); } });
  $('customGuestInput').addEventListener('input', (e) => { state.guests = Math.max(1, Math.min(50, Number(e.target.value) || 1)); $('selectedGuestLabel').textContent = `${state.guests} Guests`; updateHeaderBadges(); });
  document.querySelectorAll('#posPayStatusGroup .select-btn-3d').forEach((b) => b.addEventListener('click', () => { state.posPayStatus = b.dataset.posPay; document.querySelectorAll('#posPayStatusGroup .select-btn-3d').forEach((x) => x.classList.toggle('active', x === b)); }));

  $('btnSaveWaiterName').addEventListener('click', () => { const val = $('waiterNameInput').value.trim(); if (!val) return; state.waiterName = val; try { localStorage.setItem(STORAGE_KEYS.WAITER, val); } catch (e) {} showToast('Saved'); });
  $('btnTestRawBtPrint').addEventListener('click', () => triggerSlipPrint({ orderNumber: 'TEST-01', orderType: 'Dine-In', tableId: 'table_1', guests: 2, items: [{ qty: 1, name: 'Chicken Karahi', unitPrice: 1000 }], totalAmount: 1000 }, 'kitchen'));
  $('themeButtons').addEventListener('click', (e) => { const b = e.target.closest('[data-theme-choice]'); if (!b) return; const mode = b.dataset.themeChoice; document.documentElement.classList.toggle('dark', mode === 'dark'); document.documentElement.dataset.theme = mode; try { localStorage.setItem(STORAGE_KEYS.THEME, mode); } catch (e) {} });
  $('paperWidthButtons').addEventListener('click', (e) => { const b = e.target.closest('[data-paper]'); if (b) { state.paperWidth = b.dataset.paper; showToast(state.paperWidth); } });
  $('printModeButtons').addEventListener('click', (e) => { const b = e.target.closest('[data-print-mode]'); if (b) { state.printMode = b.dataset.printMode; showToast(state.printMode); } });
}

function init() {
  loadLocalState();
  renderCategories();
  renderMenu();
  syncChannelInputs('Dine-In');
  updateFloatingCartBar();
  updateHeaderBadges();
  renderBumpBars();
  bindEvents();
  setupHourlyAndWakeSyncDetector();
  initAuthListener();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

