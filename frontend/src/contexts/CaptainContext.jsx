import { useCallback, useState } from "react";
import { CaptainDataContext } from "./contexts";

export default function CaptainContext({ children }) {
  const [captain, setCaptain] = useState(null);
  const [delivery, setDelivery] = useState(null);
  const captainId = captain?._id;
  const currentOrder = delivery?.captainId === captainId ? delivery?.order : null;
  const setCurrentOrder = useCallback((order) => setDelivery({ captainId, order }), [captainId]);
  return (
    <CaptainDataContext.Provider value={{ captain, setCaptain, currentOrder, setCurrentOrder }}>
      {children}
    </CaptainDataContext.Provider>
  );
}
