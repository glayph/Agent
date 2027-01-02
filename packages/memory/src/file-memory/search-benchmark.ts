/** Fixed Bengali / English retrieval set used to compare search methods. Do not tune it to a method. */
export const DOCS: Array<[string, string]> = [
  ["deploy", "The production deployment runs on Ubuntu servers inside Oracle VirtualBox."],
  ["editor", "I prefer the Vim editor with a dark theme for all of my coding."],
  ["backup", "Database backups are copied to the external drive every Friday night."],
  ["meeting", "The weekly team meeting was moved to Tuesday at 10 in the morning."],
  ["password", "Password rotation for the staging server happens once a month."],
  ["budget", "The marketing budget for the next quarter has been approved by the board."],
  ["flight", "My flight to Singapore departs on the 14th from terminal two."],
  ["allergy", "The office lunch order must not contain peanuts."],
  ["browser", "Browser automation is done with Playwright and a persistent Chrome profile."],
  ["license", "The plugin marketplace code is released under the Apache license."],
  ["memory-bn", "মেমোরি সিস্টেম SQLite ডাটাবেসে গ্রাফ আকারে তথ্য রাখে।"],
  ["language-bn", "আমার পছন্দের উত্তরের ভাষা বাংলা, সংক্ষিপ্ত উত্তর চাই।"],
  ["server-bn", "সার্ভারের ব্যাকআপ প্রতি শুক্রবার রাতে বাইরের ড্রাইভে রাখা হয়।"],
  ["meeting-bn", "সাপ্তাহিক মিটিং মঙ্গলবার সকাল দশটায় সরানো হয়েছে।"],
  ["food-bn", "অফিসের দুপুরের খাবারে বাদাম দেওয়া যাবে না।"],
  ["travel-bn", "আগামী মাসে চট্টগ্রামে বেড়াতে যাওয়ার পরিকল্পনা আছে।"],
  ["project-bn", "প্রজেক্টের কোডনেম ফ্যালকন, এটি উইন্ডোজে চলবে।"],
  ["weather-bn", "আজকের আবহাওয়া খুব সুন্দর, বিকেলে বৃষ্টি হতে পারে।"],
  ["payment-bn", "ইন্টারনেট বিল প্রতি মাসের পাঁচ তারিখে দিতে হয়।"],
  ["health-bn", "ডাক্তারের সাথে দেখা করার দিন বৃহস্পতিবার ঠিক করা হয়েছে।"],
  ["mixed-build", "Build fail করলে আগে node_modules মুছে আবার install করতে হবে।"],
  ["mixed-ui", "Dashboard এর UI তে Liquid Glass design ব্যবহার করা হবে।"],
];

/** [query, id of the document that answers it] */
export const QUERIES: Array<[string, string]> = [
  ["where does production deployment run", "deploy"],
  ["which editor do I prefer", "editor"],
  ["when are the database backups copied", "backup"],
  ["what day is the team meeting", "meeting"],
  ["how often are staging passwords rotated", "password"],
  ["was the marketing budget approved", "budget"],
  ["when does my flight leave", "flight"],
  ["what should the lunch order avoid", "allergy"],
  ["automating the browser", "browser"],
  ["which license covers the plugins", "license"],
  ["মেমোরিতে তথ্য কোথায় রাখা হয়", "memory-bn"],
  ["আমি কোন ভাষায় উত্তর পছন্দ করি", "language-bn"],
  ["সার্ভার ব্যাকআপ কবে হয়", "server-bn"],
  ["মিটিংটা কখন", "meeting-bn"],
  ["দুপুরে কী খাবার দেওয়া যাবে না", "food-bn"],
  ["চট্টগ্রাম যাওয়ার পরিকল্পনা", "travel-bn"],
  ["প্রজেক্টটির কোডনেম কী", "project-bn"],
  ["আজ কি বৃষ্টি হবে", "weather-bn"],
  ["ইন্টারনেটের বিল কবে দিতে হয়", "payment-bn"],
  ["ডাক্তার দেখানোর দিন", "health-bn"],
  ["build ফেল করলে কী করব", "mixed-build"],
  ["dashboard এর ডিজাইন কেমন হবে", "mixed-ui"],
];

/** Queries that no document answers; a good method returns little or nothing confident. */
export const UNRELATED: string[] = [
  "what is the capital of the moon",
  "how do I knit a sweater",
  "আমি কি গিটার বাজাতে পারি",
  "তুমি কেমন আছো",
];

/** Harder cases: inflections, spelling variants, long function-word questions and other languages. */
export const HARD_DOCS: Array<[string, string]> = [
  ["d-hi", "सर्वर का बैकअप हर शुक्रवार रात को लिया जाता है।"],
  ["d-es", "La reunión del equipo se trasladó al martes por la mañana."],
  ["d-noise1", "This is what we do when you are with us and it is for the best of all."],
  ["d-noise2", "আমি এবং আমার জন্য এটা যে করা হবে, তার থেকে বেশি কিছু নয়।"],
];
export const HARD_QUERIES: Array<[string, string]> = [
  ["deploying", "deploy"],
  ["what is it that you do with the backups of the databases", "backup"],
  ["can you tell me about the meetings of the team", "meeting"],
  ["rotating passwords", "password"],
  ["licensing of the marketplace", "license"],
  ["মিটিংগুলোর সময়", "meeting-bn"],
  ["প্রজেক্টের কোডনেমটা", "project-bn"],
  ["আবহাওয়ার খবর", "weather-bn"],
  ["মেমরি ডেটাবেস", "memory-bn"],
  ["আমার জন্য কি এটা বলবেন যে বিল কবে দিতে হবে", "payment-bn"],
  ["बैकअप कब होता है", "d-hi"],
  ["cuándo es la reunión", "d-es"],
];
