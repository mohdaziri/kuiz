// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCW-icTSS3alxhdi8fqcq9ruVJ2s2-Sg_Q",
  authDomain: "kuiz-a85d2.firebaseapp.com",
  databaseURL: "https://kuiz-a85d2-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "kuiz-a85d2",
  storageBucket: "kuiz-a85d2.firebasestorage.app",
  messagingSenderId: "990994554584",
  appId: "1:990994554584:web:6007608db4045976d9c1ad",
  measurementId: "G-VFQSRECKQ5"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);