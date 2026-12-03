
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyC9HHjWaPIsuE7xosVNvIMzGN3zoHnB8xw",
  authDomain: "splite-settle.firebaseapp.com",
  projectId: "splite-settle",
  storageBucket: "splite-settle.firebasestorage.app",
  messagingSenderId: "712348243253",
  appId: "1:712348243253:web:71b52a31280147a925a87c"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);

export default app;
