import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource-variable/inter";
import "./ui/styles.css";
import App from "./App";
import UserContext from "./contexts/UserContxt";
import CaptainContext from "./contexts/CaptainContext";
import AdminContext from "./contexts/AdminContext";
import SocketProvider from "./contexts/SocketContext";
import { ThemeProvider } from "./ui/Theme";

createRoot(document.getElementById("root")).render(
  <ThemeProvider><AdminContext><CaptainContext><UserContext><SocketProvider><BrowserRouter>
    <App />
  </BrowserRouter></SocketProvider></UserContext></CaptainContext></AdminContext></ThemeProvider>,
);
