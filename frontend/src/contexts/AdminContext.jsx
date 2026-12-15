import { useState } from "react";
import { AdminDataContext } from "./contexts";

export default function AdminContext({ children }) {
  const [admin, setAdmin] = useState(null);
  return <AdminDataContext.Provider value={{ admin, setAdmin }}>{children}</AdminDataContext.Provider>;
}
