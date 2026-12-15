import { useContext, useLayoutEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { IconButton } from "./Kit";
import { ThemeContext } from "./theme-context";

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => {
    const preference = localStorage.getItem("getcylinder-theme");
    return preference === "dark" || preference === "light"
      ? preference
      : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("getcylinder-theme", theme);
  }, [theme]);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function ThemeToggle() {
  const { theme, setTheme } = useContext(ThemeContext);
  const next = theme === "dark" ? "light" : "dark";
  const Icon = next === "dark" ? Moon : Sun;
  return <IconButton onClick={() => setTheme(next)} label={`Switch to ${next} theme`}><Icon size={18} /></IconButton>;
}
