/* =========================================================
   DERA SHANWARI — 3D WAITER TERMINAL (LOCAL DINE-IN & RAWBT)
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
  ORDERS: 'dera_waiter_active_orders_v4',
  TODAY_COUNT: 'dera_waiter_today_count_v4',
  WAITER: 'dera_waiter_name_v1',
  THEME: 'dera_theme_mode_v1',
  PAPER: 'dera_paper_width_v1',
  RAWBT_MODE: 'dera_rawbt_mode_v1'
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

// ALL 92 DERA SHANWARI MENU ITEMS [id, categoryName, name, description, pricePkr, imageFile, variants?]
const DEFAULT_MENU_RAW = [
  ["78cbedb4-b818-4499-9ad2-ba9f0886be50","Deals","Deal 1","5 Zinger Burgers + 1 Litre Drink",1930,"4afc0044-652e-45a3-a5ce-e9ac9190837e.png"],
  ["edfcf4d9-8271-46a9-8aa6-223535c3d940","Deals","Deal 2","1 Large Pizza + 1 Zinger + 1 Shawarma + 6 Hot Wings + 1.5L Drink",2300,"fb7a7c49-653f-4f2c-a2a7-0a3f35f9f46a.png"],
  ["9c3ddd03-1ff5-4e7a-84e4-f82c08c8b2c0","Deals","Family Deal","1 Large + 1 Small Pizza + 2 Burgers + Paratha Roll + Fries + 1.5L Drink",3150,"864cd7a3-def2-4b25-bc2b-866da3b29f7b.png"],
  ["68ceaab8-a7c9-4529-922c-f399cbf3a035","Deals","Mid Night Deal","2 Large Pizzas + 1.5 Litre Drink",2800,"8aad8fc5-2b52-4b7c-82a3-0078e10ef190.png"],
  ["0f8b8d26-afb1-431d-87fe-32629b6ccd51","Deals","Evening Deal","1 Large Pizza + 1 Litre Cold Drink",1450,"3995df48-ae5d-4f6d-b8ee-8ee2bf7bb7e2.png"],
  ["71a5215a-da09-41e4-bdd4-77351dbff654","Deals","Student Deal","1 Small Pizza + 1 Zinger Burger + 1 500ml Drink",1000,"77903dcc-0d27-4e71-bd3c-15edee5f570a.png"],
  ["150e5e86-2dec-4e23-a0d5-54986cb9d124","Bar B Q","Leg Piece","Charcoal-grilled leg quarter",400,"1fbad481-ddd6-4f95-bb65-f7829354080b.png"],
  ["c8f82ce6-5866-44ff-9972-cb5119a0d7d4","Bar B Q","Chest Piece","Flame-grilled chest piece",450,"4e54c62a-4015-41ba-bb8e-733f4731ddd4.png"],
  ["2f379d99-2ccd-4471-8ed7-bad06e134899","Bar B Q","Chicken Tikka Boti","One skewer",170,"390dc1ce-d6e2-4d30-aad3-902c7643a24a.png"],
  ["912c8e4f-6694-4f5c-af1a-a97003ecf4eb","Bar B Q","Malai Boti","One skewer",240,"40741c1b-4074-488e-b809-ccbfdab13af7.png"],
  ["94fa7dfd-e72f-46e6-991e-86647b45843a","Bar B Q","Chicken Kabab","2 pieces",170,"a3c0f51e-c1e8-40ce-86df-0bd2def08470.png"],
  ["09b0946c-60bf-4d41-a0f2-94a0c1940828","Bar B Q","Beef Kabab","4 pieces",900,"e8b0b17c-fd6e-41a8-86c4-e77f9eed8f61.png"],
  ["ea1cc4f2-5dd4-440c-b20c-cea089be57eb","Bar B Q","Reshmi Kabab","4 pieces",1000,"206cb609-0764-4618-a274-23f10712cf34.png"],
  ["2eb81b9a-2e0a-4f3f-851a-6a5e767e85f6","Chicken Karahi","Chicken Karahi","Full",1000,"869593e7-89e4-4fce-a09a-17e598526672.png"],
  ["56f463fa-d8ba-447d-89b7-18a4351324dd","Chicken Karahi","Chicken Achari Karahi","Full",1050,"695caafc-f7d6-4ee7-a484-349f35007f7c.png"],
  ["672ae722-4391-4666-af51-634be2dfd4c8","Chicken Karahi","Chicken Black Pepper Karahi","Full",1070,"73a646e0-f651-4908-a399-6bfb8649c187.png"],
  ["f7052b13-a104-43f3-820a-1b6557feb8b1","Chicken Karahi","Chicken White Karahi","Full",1150,"33f5205c-b36d-413a-96c8-9cbc202d9caa.png"],
  ["fbba1b67-12b3-4b21-abd6-76ce5a4fba49","Chicken Karahi","Shanwari Special Chicken Karahi","Full",1170,"4cae38f6-440a-4df1-9c4e-934c4622bc2a.png"],
  ["48b9de9d-6614-4ab7-bf91-51633ed2f2b7","Chicken Karahi","Chicken Malai Boti Karahi","Full",1200,"fac5a968-57fb-49cb-900c-e09d7385b533.png"],
  ["7638944d-73ba-45e5-a2d6-ee5198060a66","Chicken Karahi","Chicken Tikka Karahi","3 skewers",800,"134d1215-ec4a-4123-8658-b013d5894350.png"],
  ["8a15ee3a-5821-494a-a425-aaa9b65b20f4","Chicken Karahi","Chicken Kabab Karahi","3 skewers",800,"4f69ca91-6d92-404c-80ae-2be2ddb93d5d.png"],
  ["49b191cc-f9c9-42a0-8976-01b73b8c8512","Mutton Karahi","Mutton Sada Karahi","Full",2100,"4b4fd4f7-df66-4496-afa7-36d3eba0d379.png"],
  ["c8a2c62d-1d9f-4071-be39-c3b9e5f7ab5c","Mutton Karahi","Mutton Achari Karahi","Full",2150,"fd3e9846-5f0b-4566-a5e4-0c017594e7bf.png"],
  ["25e3967c-e86a-44e4-b39d-d4f0545c4681","Mutton Karahi","Mutton Black Pepper Karahi","Full",2150,"118a47cb-b12a-48c2-991d-d819f1cc2c82.png"],
  ["d46304b9-927f-44bf-8342-bb6bff0bac1e","Mutton Karahi","Mutton Peshawari Karahi","Full",2150,"04117cbf-bffa-4f09-aaf7-7bfb8445211e.png"],
  ["39915ea8-6d26-44d2-98b0-aba98604a7c3","Mutton Karahi","Mutton White Karahi","Full",2250,"cda2dcaa-214a-4c52-9414-36b2f18e064e.png"],
  ["ca7fe268-d783-42ec-9394-a20c2747f9d5","Mutton Karahi","Mutton Zaitoon Karahi","Full",2300,"2c5fb187-eafe-4fca-91b2-c4b78bf61300.png"],
  ["f3f2e769-35b5-4893-b1ed-633ba748bbff","Mutton Karahi","Shanwari Special Mutton Karahi","Full",2350,"bce6caf8-b183-4726-b909-dfb554bd1ee7.png"],
  ["f5c866eb-cfd2-478e-bb96-656493747b6f","Mutton Karahi","Mutton Namkeen Karahi","Full",2100,"b22718c7-9d6c-4562-a204-1feab6ffcf48.png"],
  ["95ca9352-3e75-457c-b107-f510a4292482","Mutton Karahi","Dera Special Mutton Khana","Full",2300,"84ec48b6-b3b0-4702-9302-30b017612629.png"],
  ["3ac112d9-80a8-4aad-bb1f-a38fa810e580","Beef Karahi","Beef Sada Karahi","Full Karahi",1150,"b58b6af1-c0db-49e8-ae86-750c4ea233e9.png"],
  ["1340a11e-e495-4dad-91e2-6cdac55c0eef","Beef Karahi","Beef Achari Karahi","Full Karahi",1170,"65b5ee2b-fdc5-4423-890b-f9b36b501664.png"],
  ["8930694a-6e37-4836-b1ce-a819281b6315","Beef Karahi","Beef Black Pepper Karahi","Full Karahi",1250,"b34fc29a-cf32-4f23-849b-8597271c5c86.png"],
  ["06ee7bfb-6ccd-4e4d-a385-615108d0ca44","Beef Karahi","Special Shanwari Beef Karahi","Full Karahi",1250,"9c44e329-969b-41dc-957c-7362bad28817.png"],
  ["12739d89-8918-40f2-8660-556cb033c340","Beef Karahi","Beef White Karahi","Full Karahi",1300,"5c296cea-ca9d-479c-8d43-4c90e22f66a4.png"],
  ["e1a994b5-97b1-4d50-adc0-0b3c163cfa84","Beef Karahi","Beef Zaitoon Karahi","Full Karahi",1350,"3304cdf6-4d8f-4e18-a9f1-edbc05512d92.png"],
  ["8ab481c7-852f-4f6f-8422-b3cce8432e13","Handi","Chicken Achari Handi","Full",1150,"e642c1ec-41ab-4ec8-86d8-a107fa265027.png"],
  ["34db532d-092a-455e-9ea7-abac959c41a3","Handi","Chicken White Handi","Full",1250,"871eeda4-0452-4767-b903-69c3a557ec00.png"],
  ["ce301277-6acd-41ec-b343-c7d46eee443a","Handi","Creamy Jalfrezi Handi","Full",900,"49129a82-57f6-40c4-aa0f-ad4927be5f87.png"],
  ["dc02ef0f-d610-4e61-a3ce-3c9bc089ebf5","Daal & Sabzi","Daal Chana Sada","Plate",250,"fe4e3410-41ee-4652-b524-19de00fe18bc.png"],
  ["35fb737b-536c-4eff-9fe7-c20ba2973b96","Daal & Sabzi","Mix Sabzi","Plate",200,"a56e7456-f128-4d40-ac26-958696e97d81.png"],
  ["8ca72c61-4b47-40f3-9720-1aae1a8f9b2a","Daal & Sabzi","Daal Maash","Plate",350,"f4852480-8b5e-4367-8615-0554dcdae2da.png"],
  ["5a464221-910b-4754-8bb2-293cf9adea6a","Daal & Sabzi","Shahi Daal","Special",600,"de0827dc-36db-4429-bbf4-aa8e33974271.png"],
  ["2afd55c7-15ad-41a6-a8fd-79293ba83198","Rice","Chicken Biryani","Plate",350,"7eb6f1c0-6011-400d-b306-3a9cecaa4b60.png"],
  ["08148960-ac58-4bce-bee7-275da1d38c04","Rice","Chicken Kabuli Pulao","Full",650,"f30e7678-1784-4d5c-a0e8-f9a93b1091d0.png"],
  ["6e7f4fd0-8e69-447d-8877-5bf8da8949a4","Naan-Roti","Naan / Roti","Fresh Tandoor",20,"39f602b3-fb51-404d-b571-7089813b2a43.png"],
  ["c923ea1e-435d-4ddc-b2fc-462550dd1e03","Salad & Raita","Fresh Salad","Plate",100,"c12b858a-8237-4cc0-9695-421d4f9e270f.png"],
  ["39d4676e-7967-4d8d-8f48-297cdd92a4d6","Salad & Raita","Kachumar Salad","Plate",150,"5835d757-bff6-4f58-9ce9-ac8651cdb2d6.png"],
  ["6cb6083d-a06b-422a-8234-a4e0f573ba74","Salad & Raita","Russian Salad","Bowl",400,"3c15a23f-f1bd-4e3e-8ffc-374423a1e25d.png"],
  ["081f6064-1a4a-43d4-bccd-e6245f2831ed","Salad & Raita","Raita","Cup",60,"7b3fd033-da4c-4e29-b463-7c3ce299a38f.png"],
  ["1202852f-f8ea-4069-a29e-cd7770cce29b","Pizza","Chicken Supreme Pizza","Large",550,"3e3ed5e5-fa86-4a02-96a8-3b612da55f0d.png"],
  ["61ff22ac-7d50-445a-8925-6522f47cd558","Pizza","Chicken Fajita Pizza","Large",550,"a21ca80b-5b6d-4f00-a634-e966f55b2f2d.png"],
  ["e8ceaa49-8991-4e4a-a293-01eb26c2c5b3","Pizza","Chicken Bar B.Q Pizza","Large",550,"d03ae756-0734-47e7-9b3f-b4b540d67eee.png"],
  ["252dd32e-6fa9-4865-83d6-370dc0b14585","Pizza","Achari Pizza","Large",550,"972152f6-7934-419d-a0cd-3a04048931c8.png"],
  ["b0f465ca-403e-49d8-b67c-503928c8e7ae","Pizza","Chicken Tikka Pizza","Large",550,"3632cce0-16cd-4f45-b367-3ba374b87dbe.png"],
  ["4d7b0ff8-f0eb-4721-981b-44ef2bee79c2","Pizza","Cheese Lovers Pizza","Large",550,"e3578770-91a7-45a6-bdf3-7b0d9c3aaf53.png"],
  ["087c0f18-2960-470a-bed1-a32180ad7d3e","Pizza","Vegetarian Pizza","Large",550,"fc2c51a4-4826-4d35-b610-7add46048851.png"],
  ["09681d7e-971b-4b1a-96a1-66cda9a3da76","Pizza","Hot & Spicy Pizza","Large",550,"f9999dd2-b6a1-404a-ba5f-81149e0ca65d.png"],
  ["4a4f1621-2219-47f2-83c1-19facf2a4548","Special Pizza","Kabab Crust Pizza","Large",1250,"96cb981d-bb22-4597-b720-a17e3652716e.png"],
  ["3e140029-a0f7-49b0-9d38-ca074f7e7153","Special Pizza","Stuff Crust Pizza","Large",1250,"1b23e212-86d8-4f39-a5b1-93566e13eefe.png"],
  ["a179c544-3fa1-4615-96a3-baaf11f0dacc","Special Pizza","Crown Crust Pizza","Large",1250,"3f81c8dc-1029-4856-a566-ccba2e0155ef.png"],
  ["a86132d1-1f6d-480d-895a-0ebe2168f4d6","Special Pizza","Stuff Crust Kabab Pizza","Large",1250,"e190cc63-73c4-48c2-8cb3-99db8040cefd.png"],
  ["c2014444-120f-4f8b-8bb6-30bc91f5079b","Special Pizza","Malai Botti Pizza","Large",1250,"6c5372a7-c821-4bd0-8fca-e3f2dc79f60f.png"],
  ["7ec43adb-b709-4742-8978-844dd47db7ca","Special Pizza","Extra Topping","Add-on",100,"cde5292d-22cb-46a2-a792-8d4484fa7e1c.png"],
  ["628fbfec-ee0d-4804-a5b9-c5331c1d8ab0","Burgers","Zinger Burger","Crispy Zinger",380,"7b808cb2-c1ba-43ec-a862-4cc649f04db6.png"],
  ["7fbe11b9-646c-4b07-b452-eb6c36e83467","Burgers","Zinger with Cheese","With Cheese",430,"c022db6a-67d9-437e-950b-228dbcf8aec1.png"],
  ["47a9a93f-6877-442d-8101-3ce6ffcd03af","Burgers","Chicken Petty Burger","Classic",300,"74dc0d1b-2a46-41aa-8529-12aa95c93bae.png"],
  ["10564386-7112-4d77-966b-4dc97b512822","Burgers","Chicken Burger with Cheese","With Cheese",330,"56250f44-854e-4131-887d-f70cd0422159.png"],
  ["12b03816-440f-4577-a0f5-5ba0d977ef6f","Burgers","Tower Burger","Double Stack",450,"c251ee0f-1965-4c21-9066-04006f16d52f.png"],
  ["a3ca3de4-aaf3-4255-bb80-8c9ccd9739de","Burgers","Double Decker Burger","Double Fillet",550,"c6d23f71-443b-4f90-bddd-41caf6ea04aa.png"],
  ["a0a0cb9c-b239-4708-aa2f-7822d1797390","Rolls & Shawarma","Chicken Paratha Roll","Roll",240,"10e24d62-5be7-4424-9541-0f393a25c4cf.png"],
  ["4293bd3c-f774-4c13-90aa-d3bf49a491a2","Rolls & Shawarma","Chicken Cheese Paratha Roll","Cheese Roll",290,"6e61ccbd-1ba3-47d0-bb85-8a5ca35bcd7f.png"],
  ["c105b7a5-7285-4630-9033-c456f4e5d598","Rolls & Shawarma","Zinger Paratha Roll","Zinger Roll",350,"2a25a866-805f-4074-8edd-1a6e358a749b.png"],
  ["e5d9f860-56eb-4bac-8f8b-c9a9efd17571","Rolls & Shawarma","Zinger Cheese Paratha Roll","Cheese Zinger",390,"1adb7af6-67cc-4660-8dc8-81b9f4c48ef7.png"],
  ["14108232-ac0c-429d-b07f-965d0dc00ca2","Rolls & Shawarma","Chicken Shawarma","Regular",200,"a13c1b7c-9001-449f-b76a-6537b3db1011.png"],
  ["444a9069-cbe5-4f74-9d14-d1adab9134a6","Rolls & Shawarma","Chicken Cheese Shawarma","With Cheese",250,"52a6b62f-64b8-467f-a0fa-f9fd68a8a478.png"],
  ["97a785e4-603b-49e1-a90c-c3ebd966e1b2","Rolls & Shawarma","Zinger Shawarma","Zinger",320,"bdc8c46e-9e58-419c-bd8a-1377df95c135.png"],
  ["8d970237-78bb-4b4a-96ac-490a9feb643a","Rolls & Shawarma","Zinger Cheese Shawarma","Zinger Cheese",370,"613eb19f-f547-42f2-90b8-1bafef093eee.png"],
  ["ab5f92ba-ed6b-4f4f-8e9a-3fea4134cc8d","Wings & Fries","B.B.Q Wings (6)","6 Pcs",350,"711844da-7fba-42cb-bedc-02db54b3dadc.png"],
  ["44dd7165-d20b-4600-b2b9-04d7297127d5","Wings & Fries","Hot Wings (6)","6 Pcs",350,"453b4e06-a420-42de-83ac-9fa96413abe4.png"],
  ["f841c472-e57a-4f8b-affa-cf40dc9d3949","Wings & Fries","Nuggets","Crispy Nuggets",350,"c31db058-bf93-469a-bbae-e1aa56c8d552.png"],
  ["4254da2c-8fe6-4bba-85c9-13f6a4801a1f","Wings & Fries","Fries","Regular",250,"3c1ffdde-3e6e-4e83-832a-1ad78c6dcc38.png"],
  ["0fcf9d8e-86d4-440a-9f83-2c6f06552d4c","Wings & Fries","Loaded Fries","Cheese & Chicken",650,"05aca9b6-d8ae-40fb-a9f4-35af4c3b2e86.png"],
  ["20442745-f3fb-49a6-bba0-5ff81cb4ea06","Pasta","Dera Special Pasta","Large",800,"8ac37ba1-44a5-40b8-8c38-29c221ccb038.png"],
  ["1498a666-1250-41f5-9d25-1fea2a090e75","Pasta","Crunchy Pasta","Large",700,"0009e25e-4466-4196-9e4a-51dff9d77df0.webp"],
  ["05119725-572d-41e1-9242-d0aa07a2b528","Sweets","Kheer Special","Bowl",300,"a8c5bdaf-dc98-43d4-9cda-e58cf1c33a44.png"],
  ["89651f8e-6fc8-487e-ac3a-e26986767268","Sweets","Gajar Halwa","Plate",400,"812ee795-ba07-45e8-a951-3bb45b7c7a8c.png"],
  ["efb7651c-5a2f-4611-a6ff-b711ed0e90e2","Chai","Karak Chai","Cup",70,"c9613b9b-d964-4f93-9ea5-bc30795d483b.png"],
  ["70cd5906-9ce4-4d0e-ae28-ca554f88d8b4","Chai","Gur Wali Chai","Cup",80,"ccea1024-72cb-4706-b720-398bf5276f0f.png"],
  ["46f586f7-2eed-4c87-88c1-2f61deb4f0e7","Chai","Doodh Patti","Cup",100,"888a0928-1765-4e97-a836-47540583157c.png"],
  ["a6153491-4bb0-4bc3-9c25-b8a23b7be9af","Chai","Dera Special Chai","Special",150,"277443a8-1797-4ba1-adb8-7e82236eb2ea.png"],
  ["36f69a48-bda7-4d34-8efd-53532b386c0a","Drinks","Cold Drinks & Water","Drinks & Water",60,"b876d884-1708-4859-911d-27e805036c3a.png",[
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

const DEFAULT_MENU_ITEMS = DEFAULT_MENU_RAW.map((r, idx) => ({
  id: r[0],
  categoryName: r[1],
  name: r[2],
  description: r[3],
  pricePkr: r[4],
  imageUrl: r[5] ? IMG_BASE + r[5] : '',
  variants: Array.isArray(r[6]) ? r[6].map((v) => ({ id: v[0], name: v[1], pricePkr: v[2] })) : null,
  sortOrder: idx + 1
}));

const SVG_ICONS = {
  utensils: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>',
  chef: '<svg class="ui-icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M6 13.87A4 4 0 0 1 7.41 6a5.11 5.11 0 0 1 1.05-1.54 5 5 0 0 1 7.08 0A5.11 5.11 0 0 1 16.59 6 4 4 0 0 1 18 13.87V21H6Z"/><line x1="6" y1="17" x2="18" y2="17"/></svg>',
  printer: '<svg class="ui-icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
  check: '<svg class="ui-icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  plus: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  clipboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6"/><path d="M9 16h4"/></svg>'
};

// ---------------- FIREBASE INIT ----------------
let fbAuth = null;
let fbDb = null;
try {
  const fbApp = initializeApp(FIREBASE_CONFIG);
  fbAuth = getAuth(fbApp);
  fbDb = initializeFirestore(
    fbApp,
    { experimentalForceLongPolling: true, ignoreUndefinedProperties: true },
    FIRESTORE_DB_ID
  );
} catch (err) {
  console.warn('Firebase init warning:', err);
}

// ---------------- APP STATE ----------------
const state = {
  user: null,
  approvalProfile: null,
  firebaseConnected: false,
  menuItems: [...DEFAULT_MENU_ITEMS],
  selectedCategory: 'All Menu',
  searchQuery: '',
  cart: [],
  selectedTableId: null,
  guests: 2,
  tablesMap: {},
  activeDineInOrders: [],
  todayServedCount: 0,
  detailTableId: null,
  busyPaymentMethod: 'Cash',
  waiterName: 'Waiter Staff',
  paperWidth: '58mm',
  rawbtMode: 'auto' // 'auto' | 'wifi' | 'bluetooth'
};

const $ = (id) => document.getElementById(id);

function formatPkr(amount) {
  return 'Rs ' + Number(amount || 0).toLocaleString('en-PK');
}

function showToast(msg) {
  const el = $('toastBanner');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

function normalizeTableId(rawId) {
  if (!rawId) return null;
  const s = String(rawId).trim();
  if (/^table_\d+$/i.test(s)) return s.toLowerCase();
  const m = s.match(/^T(\d+)$/i);
  if (m) return 'table_' + m[1];
  return s;
}

function getTableMeta(tableId) {
  const norm = normalizeTableId(tableId);
  return DEFAULT_TABLES.find((t) => t.id === norm) || { id: norm, code: norm || '', zone: 'Hall', seats: 4 };
}

// ---------------- FULL + HALF / MULTI-VARIANT RESOLVER ----------------
function resolveItemOptions(item) {
  const rawVars = Array.isArray(item.variants) ? item.variants : [];
  const basePrice = Math.max(0, Math.round(Number(item.pricePkr) || 0));
  if (rawVars.length === 0) return [];

  const resolved = rawVars.map((v, idx) => {
    const p = (typeof v.pricePkr === 'number' && !Number.isNaN(v.pricePkr) && v.pricePkr >= 0)
      ? Math.round(v.pricePkr)
      : Math.max(0, Math.round(basePrice + (Number(v.priceDeltaPkr) || 0)));
    return {
      id: v.id || `var_${idx}_${v.name}`,
      name: String(v.name || 'Option').trim(),
      pricePkr: p,
      isBase: false
    };
  });

  const alreadyHasBase = resolved.some(
    (opt) => opt.pricePkr === basePrice || /^(full|regular|standard|single|normal|main|large)$/i.test(opt.name)
  );

  if (basePrice > 0 && !alreadyHasBase) {
    const desc = String(item.description || '').trim();
    let baseLabel = 'Full / Standard';
    if (/^(full|full karahi|large|larg|medium|small|regular|family)$/i.test(desc)) {
      baseLabel = /^larg$/i.test(desc) ? 'Large' : desc;
    } else if (/full/i.test(desc)) {
      baseLabel = 'Full';
    } else if (/large/i.test(desc)) {
      baseLabel = 'Large';
    }
    resolved.unshift({
      id: '__base__',
      name: baseLabel,
      pricePkr: basePrice,
      isBase: true
    });
  }

  return resolved;
}

function getLowestOptionPrice(item) {
  const opts = resolveItemOptions(item);
  if (!opts.length) return Number(item.pricePkr || 0);
  return Math.min(...opts.map((o) => o.pricePkr));
}

// ---------------- LOCAL PERSISTENCE ----------------
function loadLocalState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.ORDERS) || '[]');
    if (Array.isArray(saved)) {
      state.activeDineInOrders = saved.filter((o) => o.status !== 'completed' && o.status !== 'cancelled');
    }
    state.todayServedCount = Number(localStorage.getItem(STORAGE_KEYS.TODAY_COUNT) || 0);
    const w = localStorage.getItem(STORAGE_KEYS.WAITER);
    if (w) state.waiterName = w;
    const p = localStorage.getItem(STORAGE_KEYS.PAPER);
    if (p === '58mm' || p === '80mm') state.paperWidth = p;
    const rm = localStorage.getItem(STORAGE_KEYS.RAWBT_MODE);
    if (rm === 'auto' || rm === 'wifi' || rm === 'bluetooth') state.rawbtMode = rm;
  } catch (e) {}
}

function saveLocalState() {
  try {
    localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(state.activeDineInOrders));
    localStorage.setItem(STORAGE_KEYS.TODAY_COUNT, String(state.todayServedCount));
  } catch (e) {}
}

// ---------------- RAWBT DIRECT THERMAL PRINTING (BLUETOOTH & WI-FI) ----------------
function padLine(left, right, width) {
  const l = String(left || '');
  const r = String(right || '');
  const space = Math.max(1, width - l.length - r.length);
  return l + ' '.repeat(space) + r;
}

function centerText(text, width) {
  const t = String(text || '');
  if (t.length >= width) return t;
  const pad = Math.floor((width - t.length) / 2);
  return ' '.repeat(pad) + t;
}

function buildEscPosReceipt(order, slipType) {
  const cols = state.paperWidth === '80mm' ? 48 : 32;
  const sep = '-'.repeat(cols);
  const dblSep = '='.repeat(cols);
  const ESC = '\x1B';
  const GS = '\x1D';

  const meta = order.tableId ? getTableMeta(order.tableId) : null;
  const typeLabel = `Table: ${meta ? meta.code : order.tableId} (${order.guests} Guests)`;

  let out = '';
  out += ESC + '@';
  out += ESC + 'a\x01';
  out += GS + '!\x11';
  out += (slipType === 'kitchen' ? 'KITCHEN PARCHI\n' : 'DERA SHANWARI\n');
  out += GS + '!\x00';

  if (slipType !== 'kitchen') {
    out += 'Seeray, Mandi Bahauddin\n';
    out += 'Tel: 0343-0100786\n';
  }
  out += dblSep + '\n';

  out += ESC + 'a\x00';
  out += padLine(`Order #${order.orderNumber}`, order.timeStr || '', cols) + '\n';
  out += ESC + 'E\x01' + typeLabel + '\n' + ESC + 'E\x00';
  if (order.customerName && !order.customerName.startsWith('Table ')) {
    out += `Guest: ${order.customerName}\n`;
  }
  out += `Waiter: ${order.waiterName}${slipType !== 'kitchen' ? ' | ' + (order.paymentMethod || 'Cash') : ''}\n`;
  if (order.note) {
    out += ESC + 'E\x01' + `NOTE: ${order.note}\n` + ESC + 'E\x00';
  }
  out += sep + '\n';

  order.items.forEach((it) => {
    const itemLabel = `${it.qty}x ${it.name}`;
    if (slipType === 'kitchen') {
      out += ESC + 'E\x01' + itemLabel + '\n' + ESC + 'E\x00';
    } else {
      const priceStr = Number(it.qty * it.unitPrice).toLocaleString('en-PK');
      if (itemLabel.length + priceStr.length + 1 <= cols) {
        out += padLine(itemLabel, priceStr, cols) + '\n';
      } else {
        out += itemLabel + '\n' + padLine('', priceStr, cols) + '\n';
      }
    }
  });

  out += sep + '\n';

  if (slipType !== 'kitchen') {
    out += ESC + 'E\x01';
    out += padLine('TOTAL BILL', formatPkr(order.totalAmount), cols) + '\n';
    out += ESC + 'E\x00';
    out += sep + '\n';
    out += centerText('Thank you for dining!', cols) + '\n';
  } else {
    out += centerText('Prepare Fresh - Shukriya', cols) + '\n';
  }

  out += '\n\n\n';
  out += GS + 'V\x41\x03';
  return out;
}

function sendToRawBT(escPosData) {
  const b64 = btoa(unescape(encodeURIComponent(escPosData)));

  if (state.rawbtMode === 'bluetooth') {
    launchRawBtUri(b64);
    return;
  }

  // Wi-Fi Local RawBT WebSocket (port 40213), with automatic fallback to Bluetooth RawBT Intent
  let wsHandled = false;
  try {
    const ws = new WebSocket('ws://localhost:40213/');
    ws.onopen = () => {
      wsHandled = true;
      ws.send(escPosData);
      setTimeout(() => ws.close(), 400);
      showToast('Printed via RawBT Wi-Fi');
    };
    ws.onerror = () => {
      if (!wsHandled && state.rawbtMode === 'auto') {
        launchRawBtUri(b64);
      } else if (!wsHandled) {
        showToast('RawBT Wi-Fi server not active — check RawBT app');
      }
    };
  } catch (e) {
    if (state.rawbtMode === 'auto') launchRawBtUri(b64);
  }
}

function launchRawBtUri(b64) {
  try {
    window.location.href = 'rawbt:base64,' + b64;
    showToast('Printing via RawBT Bluetooth...');
  } catch (e) {
    try {
      window.location.href = `intent:base64,${b64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
    } catch (err) {
      showToast('Please open RawBT Printer App');
    }
  }
}

function printSingleReceipt(order, slipType = 'kitchen') {
  const escPos = buildEscPosReceipt(order, slipType);
  sendToRawBT(escPos);
}

// ---------------- AUTH & ADMIN APPROVAL GATE ----------------
function updateAuthGateUI() {
  const overlay = $('authGateOverlay');
  const sSignIn = $('authStepSignIn');
  const sReq = $('authStepRequest');
  const sPend = $('authStepPending');
  const sRej = $('authStepRejected');

  if (!state.user) {
    overlay.classList.remove('hidden');
    sSignIn.classList.remove('hidden');
    sReq.classList.add('hidden');
    sPend.classList.add('hidden');
    sRej.classList.add('hidden');
    return;
  }

  const prof = state.approvalProfile;
  if (!prof) {
    overlay.classList.remove('hidden');
    sSignIn.classList.add('hidden');
    sReq.classList.remove('hidden');
    sPend.classList.add('hidden');
    sRej.classList.add('hidden');
    $('authUserEmail').textContent = state.user.email || 'Google Account';
    if (!$('approvalNameInput').value) {
      $('approvalNameInput').value = state.user.displayName || '';
    }
    return;
  }

  if (prof.status === 'approved') {
    overlay.classList.add('hidden');
    state.waiterName = prof.name || state.user.displayName || 'Waiter Staff';
    try { localStorage.setItem(STORAGE_KEYS.WAITER, state.waiterName); } catch (e) {}
    return;
  }

  overlay.classList.remove('hidden');
  sSignIn.classList.add('hidden');
  sReq.classList.add('hidden');

  if (prof.status === 'rejected') {
    sPend.classList.add('hidden');
    sRej.classList.remove('hidden');
  } else {
    sRej.classList.add('hidden');
    sPend.classList.remove('hidden');
    $('pendingUserName').textContent = prof.name || state.user.displayName || 'Waiter';
  }
}

let unsubApproval = null;
let unsubTables = null;
let unsubOrders = null;

function startRealtimeSync() {
  if (!fbDb) return;

  // 1. Live Menu Items from Firestore (merges cleanly with all 92 items)
  onSnapshot(collection(fbDb, 'menuItems'), (snap) => {
    if (snap.empty) return;
    const remoteMap = new Map();
    snap.forEach((d) => {
      const x = d.data() || {};
      if (x.available === false) return;
      remoteMap.set(d.id, {
        id: d.id,
        categoryName: x.categoryName || 'Menu',
        name: x.name || 'Dish',
        description: x.description || '',
        pricePkr: Number(x.pricePkr || 0),
        imageUrl: x.imageUrl || '',
        variants: Array.isArray(x.variants) ? x.variants : null,
        sortOrder: Number(x.sortOrder || 99)
      });
    });

    if (remoteMap.size > 0) {
      // Keep any default items not yet migrated, plus all Firestore items
      const merged = [...remoteMap.values()];
      DEFAULT_MENU_ITEMS.forEach((def) => {
        if (!remoteMap.has(def.id)) merged.push(def);
      });
      merged.sort((a, b) => a.sortOrder - b.sortOrder);
      state.menuItems = merged;
      renderCategories();
      renderMenu();
    }
  });

  // 2. Live Tables Sync
  if (!unsubTables) {
    unsubTables = onSnapshot(
      collection(fbDb, 'tables'),
      (snap) => {
        state.firebaseConnected = true;
        $('syncStatusDot').className = 'sync-dot online';
        const nextMap = {};
        snap.forEach((d) => {
          const normId = normalizeTableId(d.id);
          nextMap[normId] = { id: normId, ...(d.data() || {}) };
        });
        state.tablesMap = nextMap;
        updateHeaderBadges();
        if (!$('modalTables').classList.contains('hidden')) renderTablesModal();
        if (!$('modalViewOrder').classList.contains('hidden')) renderViewOrderModal();
      },
      () => {
        state.firebaseConnected = false;
        $('syncStatusDot').className = 'sync-dot offline';
      }
    );
  }

  // 3. Live Dine-In Orders (Remains visible until table is freed)
  if (!unsubOrders) {
    const qActive = query(
      collection(fbDb, 'orders'),
      where('status', 'in', ['pending', 'accepted', 'preparing', 'ready', 'served', 'active'])
    );
    unsubOrders = onSnapshot(
      qActive,
      (snap) => {
        state.firebaseConnected = true;
        $('syncStatusDot').className = 'sync-dot online';
        const list = [];
        snap.forEach((d) => {
          const data = d.data() || {};
          const rawType = String(data.orderType || '').toLowerCase();
          if (rawType !== 'dine_in' && rawType !== 'dine-in' && !data.tableId) return;

          const rawItems = Array.isArray(data.items) ? data.items : [];
          const mappedItems = rawItems.map((it) => ({
            key: it.key || it.itemId || it.id || it.name,
            itemId: it.itemId || it.id || it.name,
            name: it.name || 'Item',
            unitPrice: Number(it.unitPrice ?? it.pricePkr ?? 0),
            qty: Number(it.qty ?? it.quantity ?? 1)
          }));
          const totalAmount = Number(data.totalPkr ?? data.totalAmount ?? mappedItems.reduce((s, x) => s + x.qty * x.unitPrice, 0));

          list.push({
            id: d.id,
            orderNumber: data.orderNumber || d.id.slice(-4),
            status: data.status || 'preparing',
            tableId: normalizeTableId(data.tableId),
            guests: Number(data.guestCount ?? data.guests ?? 2),
            customerName: data.customerName || '',
            paymentMethod: data.paymentMethod || 'Cash',
            waiterName: data.serverName || data.waiterName || 'Waiter',
            note: data.note || '',
            items: mappedItems,
            totalAmount,
            createdAt: data.createdAt || '',
            timeStr: data.timeStr || (data.createdAt ? new Date(data.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
          });
        });

        list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        state.activeDineInOrders = list;
        saveLocalState();
        updateHeaderBadges();
        if (!$('modalTables').classList.contains('hidden')) renderTablesModal();
        if (!$('modalTableDetail').classList.contains('hidden')) renderTableDetailModal();
        if (!$('modalOrders').classList.contains('hidden')) renderOrdersModal();
      },
      () => {
        state.firebaseConnected = false;
        $('syncStatusDot').className = 'sync-dot offline';
      }
    );
  }
}

function initAuthListener() {
  if (!fbAuth || !fbDb) {
    updateAuthGateUI();
    return;
  }

  getRedirectResult(fbAuth).catch(() => {});

  onAuthStateChanged(fbAuth, async (user) => {
    state.user = user || null;
    if (unsubApproval) { unsubApproval(); unsubApproval = null; }

    if (!user) {
      state.approvalProfile = null;
      updateAuthGateUI();
      return;
    }

    try {
      const adminSnap = await getDoc(doc(fbDb, 'admins', user.uid));
      if (adminSnap.exists() && adminSnap.data().active) {
        state.approvalProfile = { uid: user.uid, name: adminSnap.data().name || user.displayName || 'Admin', status: 'approved' };
        updateAuthGateUI();
        startRealtimeSync();
        return;
      }
    } catch (e) {}

    const waiterRef = doc(fbDb, 'waiters', user.uid);
    unsubApproval = onSnapshot(
      waiterRef,
      (snap) => {
        state.approvalProfile = snap.exists() ? { id: snap.id, ...snap.data() } : null;
        updateAuthGateUI();
        if (state.approvalProfile && state.approvalProfile.status === 'approved') {
          startRealtimeSync();
        }
      },
      (err) => {
        $('authErrorMsg').textContent = err.message || 'Unable to verify approval status.';
        $('authErrorMsg').classList.remove('hidden');
      }
    );
  });
}

// ---------------- TABLE & ORDER HELPERS ----------------
function getTableActiveOrder(tableId) {
  const norm = normalizeTableId(tableId);
  return state.activeDineInOrders.find(
    (o) => o.tableId === norm && !['completed', 'cancelled'].includes(o.status)
  ) || null;
}

function isTableBusy(tableId) {
  const norm = normalizeTableId(tableId);
  if (getTableActiveOrder(norm)) return true;
  const remote = state.tablesMap[norm];
  return Boolean(remote && remote.status === 'occupied');
}

function updateHeaderBadges() {
  const busyCount = DEFAULT_TABLES.filter((t) => isTableBusy(t.id)).length;
  $('badgeFreeTables').textContent = String(DEFAULT_TABLES.length - busyCount);

  const readyCount = state.activeDineInOrders.filter((o) => o.status === 'ready').length;
  const badge = $('badgeActiveOrders');
  if (readyCount > 0) {
    badge.textContent = `${readyCount} RDY`;
    badge.className = 'nav-badge badge-ready-pulse';
    $('headerSubLine').textContent = `${readyCount} Table Order${readyCount > 1 ? 's' : ''} Ready to Serve`;
  } else {
    badge.textContent = String(state.activeDineInOrders.length);
    badge.className = 'nav-badge badge-primary';
    $('headerSubLine').textContent = 'Waiter Terminal • RawBT Bluetooth/Wi-Fi';
  }

  const ctx = $('activeContextBadge');
  if (state.selectedTableId) {
    const meta = getTableMeta(state.selectedTableId);
    ctx.textContent = `${meta.code} • ${state.guests}G`;
    ctx.classList.remove('hidden');
  } else {
    ctx.classList.add('hidden');
  }
}

// ---------------- RENDER MENU ----------------
function renderCategories() {
  const seen = new Set(['All Menu']);
  const cats = ['All Menu'];
  state.menuItems.forEach((it) => {
    if (it.categoryName && !seen.has(it.categoryName)) {
      seen.add(it.categoryName);
      cats.push(it.categoryName);
    }
  });
  $('categoryStrip').innerHTML = cats
    .map((c) => `<button type="button" class="cat-pill-3d ${state.selectedCategory === c ? 'active' : ''}" data-category="${c}">${c}</button>`)
    .join('');
}

function getItemCartQty(itemId) {
  return state.cart.filter((c) => c.itemId === itemId).reduce((s, c) => s + c.qty, 0);
}

function renderMenu() {
  const grid = $('menuGrid');
  const empty = $('emptyMenuState');
  const q = state.searchQuery.trim().toLowerCase();

  const filtered = state.menuItems.filter((item) => {
    const matchCat = state.selectedCategory === 'All Menu' || item.categoryName === state.selectedCategory;
    if (!matchCat) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.categoryName.toLowerCase().includes(q) ||
      (item.description && item.description.toLowerCase().includes(q))
    );
  });

  if (!filtered.length) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  grid.innerHTML = filtered.map((item) => {
    const qty = getItemCartQty(item.id);
    const options = resolveItemOptions(item);
    const hasVar = options.length > 0;
    const displayPrice = hasVar ? getLowestOptionPrice(item) : item.pricePkr;

    const media = item.imageUrl
      ? `<img src="${item.imageUrl}" alt="${item.name}" loading="lazy" onerror="this.outerHTML='<div class=\\'food-fallback-art\\'>${SVG_ICONS.utensils.replace(/"/g, '&quot;')}</div>'" />`
      : `<div class="food-fallback-art">${SVG_ICONS.utensils}</div>`;

    const action = qty > 0 && !hasVar
      ? `<div class="stepper-3d">
          <button type="button" class="stepper-btn" data-dec-item="${item.id}">−</button>
          <span class="stepper-val">${qty}</span>
          <button type="button" class="stepper-btn" data-inc-item="${item.id}">+</button>
        </div>`
      : `<button type="button" class="btn-add-3d" data-add-item="${item.id}" aria-label="Add">${SVG_ICONS.plus}</button>`;

    return `
      <article class="food-card-3d ${qty > 0 ? 'in-cart' : ''}">
        <div class="food-media" data-add-item="${item.id}">
          ${media}
          ${qty > 0 ? `<span class="cart-qty-corner">${qty}×</span>` : ''}
          ${hasVar ? `<span class="variant-chip">${options.length} options</span>` : ''}
        </div>
        <div class="food-body">
          <div>
            <h3 class="food-title">${item.name}</h3>
            <p class="food-cat-tag">${item.categoryName}</p>
          </div>
          <div class="food-footer">
            <span class="food-price">${hasVar ? 'From ' : ''}${formatPkr(displayPrice)}</span>
            ${action}
          </div>
        </div>
      </article>`;
  }).join('');
}

// ---------------- CART & VIEW ORDER ----------------
function addToCart(item, option = null) {
  const key = option ? `${item.id}__${option.id}` : item.id;
  const unitPrice = option ? Number(option.pricePkr) : Number(item.pricePkr);
  const labelName = option ? `${item.name} (${option.name})` : item.name;
  const existing = state.cart.find((c) => c.key === key);
  if (existing) existing.qty += 1;
  else state.cart.push({ key, itemId: item.id, name: labelName, unitPrice, qty: 1 });

  renderMenu();
  updateFloatingCartBar();
  showToast(`Added: ${labelName}`);
}

function handleAddMenuItem(itemId) {
  const item = state.menuItems.find((m) => m.id === itemId);
  if (!item) return;
  const options = resolveItemOptions(item);
  if (options.length > 0) {
    $('variantModalTitle').textContent = item.name;
    $('variantModalSub').textContent = 'Select Full, Half or Size';
    $('variantOptionsList').innerHTML = options
      .map((opt) => `<button type="button" class="variant-option-btn" data-pick-variant="${opt.id}" data-parent-item="${item.id}"><span>${opt.name}</span><span>${formatPkr(opt.pricePkr)}</span></button>`)
      .join('');
    openModal('modalVariants');
    return;
  }
  addToCart(item, null);
}

function changeSimpleItemQty(itemId, delta) {
  const idx = state.cart.findIndex((c) => c.itemId === itemId);
  if (idx === -1) return;
  state.cart[idx].qty += delta;
  if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
  renderMenu();
  updateFloatingCartBar();
}

function getCartTotals() {
  return {
    totalQty: state.cart.reduce((s, c) => s + c.qty, 0),
    totalAmount: state.cart.reduce((s, c) => s + c.qty * c.unitPrice, 0)
  };
}

function updateFloatingCartBar() {
  const bar = $('floatingCartBar');
  const { totalQty, totalAmount } = getCartTotals();
  if (!totalQty) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  $('cartItemCountBadge').textContent = `${totalQty} Item${totalQty > 1 ? 's' : ''}`;
  $('cartTotalText').textContent = formatPkr(totalAmount);
}

function renderViewOrderModal() {
  const container = $('cartItemsContainer');
  const { totalAmount } = getCartTotals();

  container.innerHTML = !state.cart.length
    ? `<p class="modal-sub">No dishes selected yet.</p>`
    : state.cart.map((row, idx) => `
        <div class="cart-row">
          <div class="cart-row-info">
            <p class="cart-row-name">${row.name}</p>
            <p class="cart-row-sub">${formatPkr(row.unitPrice)} each</p>
          </div>
          <div class="stepper-3d">
            <button type="button" class="stepper-btn" data-cart-dec="${idx}">−</button>
            <span class="stepper-val">${row.qty}</span>
            <button type="button" class="stepper-btn" data-cart-inc="${idx}">+</button>
          </div>
        </div>`).join('');

  $('checkoutTableButtons').innerHTML = DEFAULT_TABLES.map((tbl) => {
    const busy = isTableBusy(tbl.id);
    const sel = state.selectedTableId === tbl.id;
    return `<button type="button" class="tbl-pill-btn ${busy ? 'occupied' : ''} ${sel ? 'selected' : ''}" data-select-table="${tbl.id}">${tbl.code}<span>${busy ? 'Busy' : 'Free'}</span></button>`;
  }).join('');

  $('selectedGuestLabel').textContent = `${state.guests} Guest${state.guests > 1 ? 's' : ''}`;
  document.querySelectorAll('#guestButtons .select-btn-3d').forEach((b) => {
    const v = b.dataset.guests;
    b.classList.toggle('active', v === 'custom' ? state.guests > 6 : Number(v) === state.guests);
  });

  $('checkoutGrandTotal').textContent = formatPkr(totalAmount);
}

// ---------------- PLACE LOCAL DINE-IN ORDER & SYNC TO ADMIN/COUNTER ----------------
async function handlePlaceTableOrder(printMode) {
  if (!state.cart.length) { showToast('Please add items from menu first'); return; }
  if (!state.selectedTableId) { showToast('Please select a Table first'); return; }

  const now = new Date();
  const isoNow = now.toISOString();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const note = $('orderNoteInput').value.trim();
  const guestName = $('localGuestNameInput').value.trim();
  const addedItems = state.cart.map((c) => ({ ...c }));
  const existingOrder = getTableActiveOrder(state.selectedTableId);
  const tblMeta = getTableMeta(state.selectedTableId);

  let finalOrder;
  let isNewOrder = false;

  if (existingOrder) {
    addedItems.forEach((ni) => {
      const f = existingOrder.items.find((i) => i.key === ni.key);
      if (f) f.qty += ni.qty;
      else existingOrder.items.push({ ...ni });
    });
    existingOrder.guests = state.guests;
    if (guestName) existingOrder.customerName = guestName;
    if (note) existingOrder.note = note;
    existingOrder.totalAmount = existingOrder.items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
    existingOrder.timeStr = timeStr;
    finalOrder = existingOrder;
  } else {
    isNewOrder = true;
    state.todayServedCount += 1;
    const ordId = `ord_wtr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const ordNum = 100 + state.todayServedCount;
    finalOrder = {
      id: ordId,
      orderNumber: ordNum,
      status: 'preparing',
      tableId: state.selectedTableId,
      guests: state.guests,
      customerName: guestName || `Table ${tblMeta.code.replace('T', '')} Guest`,
      paymentMethod: 'Cash',
      waiterName: state.waiterName,
      note,
      items: addedItems,
      totalAmount: addedItems.reduce((s, i) => s + i.qty * i.unitPrice, 0),
      createdAt: isoNow,
      timeStr
    };
    state.activeDineInOrders.unshift(finalOrder);
  }

  saveLocalState();

  if (fbDb) {
    try {
      const firestoreItems = finalOrder.items.map((it) => ({
        id: it.itemId,
        itemId: it.itemId,
        name: it.name,
        pricePkr: it.unitPrice,
        unitPrice: it.unitPrice,
        quantity: it.qty,
        qty: it.qty,
        lineTotalPkr: it.qty * it.unitPrice
      }));

      await setDoc(
        doc(fbDb, 'orders', finalOrder.id),
        {
          id: finalOrder.id,
          orderNumber: finalOrder.orderNumber,
          channel: 'waiter_app',
          orderType: 'dine_in',
          status: 'preparing',
          tableId: finalOrder.tableId,
          tableLabel: `Table ${tblMeta.code.replace('T', '')}`,
          guestCount: finalOrder.guests,
          customerName: finalOrder.customerName,
          items: firestoreItems,
          subtotalPkr: finalOrder.totalAmount,
          totalPkr: finalOrder.totalAmount,
          paymentMethod: finalOrder.paymentMethod,
          paymentStatus: 'unpaid',
          serverName: state.waiterName,
          note: finalOrder.note || '',
          updatedAt: isoNow,
          ...(isNewOrder ? { createdAt: isoNow } : {})
        },
        { merge: true }
      );

      const numStr = finalOrder.tableId.replace('table_', '');
      await setDoc(
        doc(fbDb, 'tables', finalOrder.tableId),
        {
          id: finalOrder.tableId,
          floorId: tblMeta.zone === '2nd Floor' ? 'second_floor' : 'hall',
          floorName: tblMeta.zone,
          number: numStr,
          seats: tblMeta.seats,
          status: 'occupied',
          activeOrderId: finalOrder.id,
          guestCount: finalOrder.guests,
          serverName: state.waiterName,
          updatedAt: isoNow
        },
        { merge: true }
      );
    } catch (e) {
      console.warn('Firestore sync queued:', e);
    }
  }

  state.cart = [];
  $('orderNoteInput').value = '';
  $('localGuestNameInput').value = '';
  closeModal('modalViewOrder');
  renderMenu();
  updateFloatingCartBar();
  updateHeaderBadges();

  printSingleReceipt(finalOrder, printMode);
}

// ---------------- TABLE MANAGEMENT & SHIFTING ----------------
function renderTablesModal() {
  $('tablesManagerGrid').innerHTML = DEFAULT_TABLES.map((tbl) => {
    const ord = getTableActiveOrder(tbl.id);
    const busy = isTableBusy(tbl.id);
    const remoteTbl = state.tablesMap[tbl.id];
    const guestLabel = ord ? `${ord.guests}G` : (remoteTbl && remoteTbl.guestCount ? `${remoteTbl.guestCount}G` : '');

    return `
      <button type="button" class="table-card-btn ${busy ? 'occupied' : ''}" data-manage-table="${tbl.id}">
        <div class="table-card-top"><span>${tbl.code}</span><span class="table-status-dot"></span></div>
        <span class="table-card-meta">${tbl.zone} • ${tbl.seats} Seats</span>
        <strong style="font-size:12px;color:${busy ? 'var(--danger)' : 'var(--success)'}">
          ${busy ? (ord ? `${formatPkr(ord.totalAmount)} (${guestLabel})` : `Occupied (${guestLabel || 'Guest'})`) : 'Free — Tap to Order'}
        </strong>
      </button>`;
  }).join('');
}

function renderTableDetailModal() {
  const tid = state.detailTableId;
  if (!tid) return;
  const meta = getTableMeta(tid);
  const ord = getTableActiveOrder(tid);

  if (ord) {
    $('detailTableTitle').textContent = `Table ${meta.code} • Order #${ord.orderNumber}`;
    $('detailTableMeta').textContent = `${ord.guests} Guests • ${ord.status.toUpperCase()} • ${ord.customerName || 'Dine-In'}`;
    $('detailTableAmount').textContent = formatPkr(ord.totalAmount);
    $('detailTableItems').innerHTML = ord.items.map((it) => `
      <div class="busy-item-line">
        <span>${it.qty}× ${it.name}</span>
        <strong>${formatPkr(it.qty * it.unitPrice)}</strong>
      </div>`).join('');
  } else {
    $('detailTableTitle').textContent = `Table ${meta.code} • Active Guest`;
    $('detailTableMeta').textContent = 'Occupied';
    $('detailTableAmount').textContent = 'Syncing...';
    $('detailTableItems').innerHTML = `<div class="busy-item-line"><span>Add items or mark Paid to free table</span></div>`;
  }

  const freeTables = DEFAULT_TABLES.filter((t) => t.id !== tid && !isTableBusy(t.id));
  $('shiftTableButtons').innerHTML = !freeTables.length
    ? `<span class="modal-sub">No free tables available</span>`
    : freeTables.map((t) => `<button type="button" class="tbl-pill-btn" data-shift-to="${t.id}">${t.code}<span>Free</span></button>`).join('');

  document.querySelectorAll('#busyPaymentButtons .select-btn-3d').forEach((b) => {
    b.classList.toggle('active', b.dataset.busyPayment === state.busyPaymentMethod);
  });
}

async function handleShiftTable(targetTableId) {
  const fromTid = state.detailTableId;
  const ord = fromTid && getTableActiveOrder(fromTid);
  if (!fromTid || !ord) return;

  const targetMeta = getTableMeta(targetTableId);
  const isoNow = new Date().toISOString();

  ord.tableId = targetTableId;
  if (state.selectedTableId === fromTid) state.selectedTableId = targetTableId;
  state.detailTableId = targetTableId;
  saveLocalState();

  if (fbDb) {
    try {
      await updateDoc(doc(fbDb, 'orders', ord.id), {
        tableId: targetTableId,
        tableLabel: `Table ${targetMeta.code.replace('T', '')}`,
        updatedAt: isoNow
      });
      await setDoc(doc(fbDb, 'tables', fromTid), { status: 'free', activeOrderId: '', guestCount: 0, serverName: '', updatedAt: isoNow }, { merge: true });
      await setDoc(doc(fbDb, 'tables', targetTableId), {
        id: targetTableId,
        floorId: targetMeta.zone === '2nd Floor' ? 'second_floor' : 'hall',
        floorName: targetMeta.zone,
        number: targetTableId.replace('table_', ''),
        seats: targetMeta.seats,
        status: 'occupied',
        activeOrderId: ord.id,
        guestCount: ord.guests,
        serverName: state.waiterName,
        updatedAt: isoNow
      }, { merge: true });
    } catch (e) {}
  }

  $('shiftTableButtons').classList.add('hidden');
  updateHeaderBadges();
  renderTablesModal();
  renderTableDetailModal();
  showToast(`Shifted to Table ${targetMeta.code}`);
}

async function handleBusyTableMarkPaid() {
  const tid = state.detailTableId;
  if (!tid) return;
  const ord = getTableActiveOrder(tid);
  const meta = getTableMeta(tid);
  const isoNow = new Date().toISOString();

  if (fbDb) {
    try {
      if (ord) {
        await updateDoc(doc(fbDb, 'orders', ord.id), {
          status: 'completed',
          paymentStatus: 'paid',
          paymentMethod: state.busyPaymentMethod,
          paidPkr: ord.totalAmount,
          completedBy: state.waiterName,
          completedAt: isoNow,
          updatedAt: isoNow
        });
      }
      await setDoc(
        doc(fbDb, 'tables', tid),
        { status: 'free', activeOrderId: '', guestCount: 0, serverName: '', updatedAt: isoNow },
        { merge: true }
      );
    } catch (e) {}
  }

  if (ord) {
    state.activeDineInOrders = state.activeDineInOrders.filter((o) => o.id !== ord.id);
    saveLocalState();
  }
  if (state.tablesMap[tid]) {
    state.tablesMap[tid].status = 'free';
    state.tablesMap[tid].activeOrderId = '';
  }
  if (state.selectedTableId === tid) state.selectedTableId = null;
  state.detailTableId = null;

  closeModal('modalTableDetail');
  updateHeaderBadges();
  renderTablesModal();
  showToast(`${meta.code} Paid (${state.busyPaymentMethod}) & Table Freed`);
}

// ---------------- ACTIVE ORDERS LIST ----------------
function renderOrdersModal() {
  const list = $('ordersListContainer');
  if (!state.activeDineInOrders.length) {
    list.innerHTML = `
      <div class="empty-state-3d">
        <div class="empty-icon-ring">${SVG_ICONS.clipboard}</div>
        <h3>No Active Table Orders</h3>
        <p>Orders stay here while guests are seated at their tables.</p>
      </div>`;
    return;
  }

  list.innerHTML = state.activeDineInOrders.map((o) => {
    const summary = o.items.map((i) => `${i.qty}× ${i.name}`).join(', ');
    const meta = getTableMeta(o.tableId);
    const isReady = o.status === 'ready';

    return `
      <div class="order-card-3d">
        <div class="order-card-head">
          <span class="order-id-tag">${meta.code} • Order #${o.orderNumber} (${o.guests}G)</span>
          <span class="${isReady ? 'badge-pill-success' : 'badge-pill-warning'}">${isReady ? 'READY TO SERVE' : o.status.toUpperCase()} • ${formatPkr(o.totalAmount)}</span>
        </div>
        <p class="order-items-summary">${summary}</p>
        <div class="pill-btn-grid cols-3">
          <button type="button" class="btn-3d btn-neutral-3d" data-kitchen-order="${o.id}">${SVG_ICONS.chef} <span>Kitchen</span></button>
          <button type="button" class="btn-3d btn-neutral-3d" data-bill-order="${o.id}">${SVG_ICONS.printer} <span>Bill</span></button>
          <button type="button" class="btn-3d btn-success-3d" data-manage-order-table="${o.tableId}">${SVG_ICONS.check} <span>Settle</span></button>
        </div>
      </div>`;
  }).join('');
}

// ---------------- PROFILE MODAL ----------------
function renderProfileModal() {
  $('profileDisplayName').textContent = state.waiterName;
  $('waiterNameInput').value = state.waiterName;
  $('profileEmailSub').textContent = state.user && state.user.email
    ? `${state.user.email} • Approved`
    : '0343-0100786 • Shift Active';

  const busyCount = DEFAULT_TABLES.filter((t) => isTableBusy(t.id)).length;
  $('statBusyTables').textContent = String(busyCount);
  $('statTodayOrders').textContent = String(state.todayServedCount);

  const isDark = document.documentElement.classList.contains('dark');
  document.querySelectorAll('#themeButtons .select-btn-3d').forEach((b) => {
    b.classList.toggle('active', b.dataset.themeChoice === (isDark ? 'dark' : 'light'));
  });
  document.querySelectorAll('#paperWidthButtons .select-btn-3d').forEach((b) => {
    b.classList.toggle('active', b.dataset.paper === state.paperWidth);
  });
  document.querySelectorAll('#printModeButtons .select-btn-3d').forEach((b) => {
    b.classList.toggle('active', b.dataset.rawbtMode === state.rawbtMode);
  });
}

async function handleSignOut() {
  if (fbAuth && state.user) {
    try { await signOut(fbAuth); } catch (e) {}
  }
  state.user = null;
  state.approvalProfile = null;
  closeModal('modalProfile');
  updateAuthGateUI();
}

async function handleDeleteAccount() {
  if (!window.confirm('Are you sure you want to permanently delete your Waiter account?')) return;
  try {
    if (fbDb && state.user) await deleteDoc(doc(fbDb, 'waiters', state.user.uid)).catch(() => {});
    if (fbAuth && fbAuth.currentUser) await deleteUser(fbAuth.currentUser);
  } catch (err) {
    if (err && err.code === 'auth/requires-recent-login') {
      showToast('Please sign in again with Google to confirm account deletion');
      await handleSignOut();
      return;
    }
  }
  try { localStorage.removeItem(STORAGE_KEYS.WAITER); } catch (e) {}
  state.user = null;
  state.approvalProfile = null;
  closeModal('modalProfile');
  updateAuthGateUI();
  showToast('Account deleted successfully');
}

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }

// ---------------- EVENT BINDINGS ----------------
function bindEvents() {
  $('btnGoogleSignIn').addEventListener('click', async () => {
    if (!fbAuth) return;
    $('authErrorMsg').classList.add('hidden');
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(fbAuth, provider);
    } catch (err) {
      if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
        signInWithRedirect(fbAuth, provider).catch(() => {});
      } else {
        $('authErrorMsg').textContent = err.message || 'Google Sign-In failed.';
        $('authErrorMsg').classList.remove('hidden');
      }
    }
  });

  $('btnSendApproval').addEventListener('click', async () => {
    if (!fbDb || !state.user) return;
    const name = $('approvalNameInput').value.trim();
    const phone = $('approvalPhoneInput').value.trim();
    if (!name) {
      $('authErrorMsg').textContent = 'Please enter your name first.';
      $('authErrorMsg').classList.remove('hidden');
      return;
    }
    $('authErrorMsg').classList.add('hidden');
    const now = new Date().toISOString();
    try {
      await setDoc(
        doc(fbDb, 'waiters', state.user.uid),
        {
          id: state.user.uid,
          uid: state.user.uid,
          email: state.user.email || '',
          photoUrl: state.user.photoURL || '',
          name,
          phone,
          role: 'waiter',
          status: 'pending',
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now
        },
        { merge: true }
      );
      showToast('Approval request sent to Admin');
    } catch (err) {
      $('authErrorMsg').textContent = err.message || 'Failed to send request.';
      $('authErrorMsg').classList.remove('hidden');
    }
  });

  ['btnGateSignOut1', 'btnGateSignOut2', 'btnGateSignOut3', 'btnProfileSignOut'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('click', handleSignOut);
  });
  $('btnDeleteAccount').addEventListener('click', handleDeleteAccount);

  // Header Navigation
  $('btnOpenTables').addEventListener('click', () => { renderTablesModal(); openModal('modalTables'); });
  $('btnOpenOrders').addEventListener('click', () => { renderOrdersModal(); openModal('modalOrders'); });
  $('btnOpenProfile').addEventListener('click', () => { renderProfileModal(); openModal('modalProfile'); });

  document.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.closeModal)));
  document.querySelectorAll('.modal-backdrop').forEach((bd) => bd.addEventListener('click', (e) => { if (e.target === bd) bd.classList.add('hidden'); }));

  // Search & Categories
  const si = $('menuSearchInput'), cb = $('btnClearSearch');
  si.addEventListener('input', () => { state.searchQuery = si.value; cb.classList.toggle('hidden', !state.searchQuery); renderMenu(); });
  cb.addEventListener('click', () => { state.searchQuery = ''; si.value = ''; cb.classList.add('hidden'); renderMenu(); });

  $('categoryStrip').addEventListener('click', (e) => {
    const b = e.target.closest('[data-category]');
    if (!b) return;
    state.selectedCategory = b.dataset.category;
    renderCategories();
    renderMenu();
  });

  // Menu Add / Stepper
  $('menuGrid').addEventListener('click', (e) => {
    const dec = e.target.closest('[data-dec-item]');
    if (dec) { e.stopPropagation(); changeSimpleItemQty(dec.dataset.decItem, -1); return; }
    const inc = e.target.closest('[data-inc-item]');
    if (inc) { e.stopPropagation(); changeSimpleItemQty(inc.dataset.incItem, 1); return; }
    const add = e.target.closest('[data-add-item]');
    if (add) handleAddMenuItem(add.dataset.addItem);
  });

  // Variant Picker (Full + Half + Sizes)
  $('variantOptionsList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick-variant]');
    if (!b) return;
    const item = state.menuItems.find((m) => m.id === b.dataset.parentItem);
    if (!item) return;
    const options = resolveItemOptions(item);
    const chosen = options.find((o) => o.id === b.dataset.pickVariant);
    if (chosen) {
      addToCart(item, chosen);
      closeModal('modalVariants');
    }
  });

  // View Order Modal
  $('btnViewOrder').addEventListener('click', () => { renderViewOrderModal(); openModal('modalViewOrder'); });

  $('cartItemsContainer').addEventListener('click', (e) => {
    const dec = e.target.closest('[data-cart-dec]');
    if (dec) {
      const i = Number(dec.dataset.cartDec);
      state.cart[i].qty -= 1;
      if (state.cart[i].qty <= 0) state.cart.splice(i, 1);
      renderViewOrderModal(); renderMenu(); updateFloatingCartBar();
      return;
    }
    const inc = e.target.closest('[data-cart-inc]');
    if (inc) {
      state.cart[Number(inc.dataset.cartInc)].qty += 1;
      renderViewOrderModal(); renderMenu(); updateFloatingCartBar();
    }
  });

  $('btnClearCart').addEventListener('click', () => {
    state.cart = []; renderViewOrderModal(); renderMenu(); updateFloatingCartBar(); closeModal('modalViewOrder');
  });

  $('checkoutTableButtons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-select-table]');
    if (!b) return;
    state.selectedTableId = b.dataset.selectTable;
    const ord = getTableActiveOrder(state.selectedTableId);
    if (ord) state.guests = ord.guests || 2;
    updateHeaderBadges(); renderViewOrderModal();
  });

  $('guestButtons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-guests]');
    if (!b) return;
    if (b.dataset.guests === 'custom') {
      $('customGuestWrap').classList.remove('hidden');
      $('customGuestInput').focus();
    } else {
      $('customGuestWrap').classList.add('hidden');
      state.guests = Number(b.dataset.guests);
      updateHeaderBadges(); renderViewOrderModal();
    }
  });

  $('customGuestInput').addEventListener('input', (e) => {
    state.guests = Math.max(1, Math.min(50, Number(e.target.value) || 1));
    $('selectedGuestLabel').textContent = `${state.guests} Guests`;
    updateHeaderBadges();
  });

  $('btnSendKitchenPrint').addEventListener('click', () => handlePlaceTableOrder('kitchen'));
  $('btnPrintAndSaveOrder').addEventListener('click', () => handlePlaceTableOrder('bill'));

  // Floor Tables Grid Click -> Dedicated Table Screen
  $('tablesManagerGrid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-manage-table]');
    if (!card) return;
    const tid = card.dataset.manageTable;
    if (!isTableBusy(tid)) {
      state.selectedTableId = tid;
      updateHeaderBadges();
      closeModal('modalTables');
      const meta = getTableMeta(tid);
      showToast(`${meta.code} Selected — Add items from Menu`);
    } else {
      state.detailTableId = tid;
      const ord = getTableActiveOrder(tid);
      state.busyPaymentMethod = (ord && ord.paymentMethod) || 'Cash';
      $('shiftTableButtons').classList.add('hidden');
      renderTableDetailModal();
      openModal('modalTableDetail');
    }
  });

  $('btnToggleShiftList').addEventListener('click', () => {
    $('shiftTableButtons').classList.toggle('hidden');
  });

  $('shiftTableButtons').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-shift-to]');
    if (btn) handleShiftTable(btn.dataset.shiftTo);
  });

  $('busyPaymentButtons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-busy-payment]');
    if (!b) return;
    state.busyPaymentMethod = b.dataset.busyPayment;
    renderTableDetailModal();
  });

  $('btnBusyAddItems').addEventListener('click', () => {
    if (!state.detailTableId) return;
    const ord = getTableActiveOrder(state.detailTableId);
    state.selectedTableId = state.detailTableId;
    if (ord) state.guests = ord.guests;
    updateHeaderBadges();
    closeModal('modalTableDetail');
    closeModal('modalTables');
    const meta = getTableMeta(state.selectedTableId);
    showToast(`Adding items to ${meta.code}`);
  });

  $('btnBusyKitchenPrint').addEventListener('click', () => {
    const ord = state.detailTableId && getTableActiveOrder(state.detailTableId);
    if (ord) printSingleReceipt(ord, 'kitchen');
    else showToast('No items found on this table yet');
  });

  $('btnBusyPrintBill').addEventListener('click', () => {
    const ord = state.detailTableId && getTableActiveOrder(state.detailTableId);
    if (ord) {
      ord.paymentMethod = state.busyPaymentMethod;
      printSingleReceipt(ord, 'bill');
    } else {
      showToast('No items found on this table yet');
    }
  });

  $('btnBusyMarkPaid').addEventListener('click', handleBusyTableMarkPaid);

  // Active Orders List Actions
  $('ordersListContainer').addEventListener('click', (e) => {
    const kBtn = e.target.closest('[data-kitchen-order]');
    if (kBtn) {
      const o = state.activeDineInOrders.find((x) => x.id === kBtn.dataset.kitchenOrder);
      if (o) printSingleReceipt(o, 'kitchen');
      return;
    }
    const bBtn = e.target.closest('[data-bill-order]');
    if (bBtn) {
      const o = state.activeDineInOrders.find((x) => x.id === bBtn.dataset.billOrder);
      if (o) printSingleReceipt(o, 'bill');
      return;
    }
    const mBtn = e.target.closest('[data-manage-order-table]');
    if (mBtn) {
      state.detailTableId = mBtn.dataset.manageOrderTable;
      closeModal('modalOrders');
      renderTableDetailModal();
      openModal('modalTableDetail');
    }
  });

  // Profile Settings & RawBT Setup
  $('btnSaveWaiterName').addEventListener('click', () => {
    const val = $('waiterNameInput').value.trim();
    if (!val) return;
    state.waiterName = val;
    try { localStorage.setItem(STORAGE_KEYS.WAITER, val); } catch (e) {}
    if (fbDb && state.user) {
      updateDoc(doc(fbDb, 'waiters', state.user.uid), { name: val, updatedAt: new Date().toISOString() }).catch(() => {});
    }
    renderProfileModal();
    showToast('Waiter name updated');
  });

  $('themeButtons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-choice]');
    if (!b) return;
    const mode = b.dataset.themeChoice;
    document.documentElement.classList.toggle('dark', mode === 'dark');
    document.documentElement.dataset.theme = mode;
    try { localStorage.setItem(STORAGE_KEYS.THEME, mode); } catch (e) {}
    renderProfileModal();
  });

  $('paperWidthButtons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-paper]');
    if (!b) return;
    state.paperWidth = b.dataset.paper;
    try { localStorage.setItem(STORAGE_KEYS.PAPER, state.paperWidth); } catch (e) {}
    renderProfileModal();
    showToast(`RawBT paper set to ${state.paperWidth}`);
  });

  $('printModeButtons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rawbt-mode]');
    if (!b) return;
    state.rawbtMode = b.dataset.rawbtMode;
    try { localStorage.setItem(STORAGE_KEYS.RAWBT_MODE, state.rawbtMode); } catch (e) {}
    renderProfileModal();
    showToast(`RawBT mode: ${state.rawbtMode.toUpperCase()}`);
  });

  $('btnTestRawBt').addEventListener('click', () => {
    printSingleReceipt(
      {
        orderNumber: 'TEST',
        tableId: 'table_1',
        guests: 2,
        waiterName: state.waiterName,
        paymentMethod: 'Cash',
        timeStr: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        items: [{ qty: 1, name: 'Waiter RawBT Test', unitPrice: 0 }],
        totalAmount: 0
      },
      'kitchen'
    );
  });
}

// ---------------- BOOT ----------------
function init() {
  loadLocalState();
  renderCategories();
  renderMenu();
  updateFloatingCartBar();
  updateHeaderBadges();
  bindEvents();
  initAuthListener();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

