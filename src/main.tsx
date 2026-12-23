import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AndroidApp } from "./android/AndroidApp";
import "./styles/app.css";

const isAndroidNative =
  typeof window !== "undefined" &&
  "__TAURI_INTERNALS__" in window &&
  /Android/i.test(navigator.userAgent);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isAndroidNative ? <AndroidApp /> : <App />}
  </React.StrictMode>,
);
