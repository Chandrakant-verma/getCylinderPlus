import React, { useContext, useEffect, useState } from "react";
import "./NotificationsPage.css";
import { SocketContext } from "../contexts/SocketContext";
import {MdNotificationsActive} from "react-icons/md";
import { NotificationContext } from "../contexts/notificationContext";

const NotificationsPage = () => {
  const { socket } = useContext(SocketContext);
  const { notifications, clearNotifications } = useContext(NotificationContext);
  const [activeMessage, setActiveMessage] = useState(false);

  useEffect(() => {
    if (!socket) return;

    const handleLocationUpdate = () => {
      setActiveMessage(true);
    };

    const handleReached = () => {
      setActiveMessage(false);
    };

    socket.on(
      "locaton_update_from_captain_throught_server",
      handleLocationUpdate,
    );
    socket.on("reached", handleReached);

    return () => {
      socket.off(
        "locaton_update_from_captain_throught_server",
        handleLocationUpdate,
      );
      socket.off("reached", handleReached);
    };
  }, [socket]);

  return (
    <div className="notifications-page">
      <div className="notifications-overlay"></div>

      <div className="notifications-content">
        <div className="notifications-card notifications-list-card">
          <div className="notification-icon">
            <MdNotificationsActive size={42} />
          </div>
          <h1>Alerts and activity</h1>

          {activeMessage && (
            <div className="notification-live-status">
              <div className="truck-icon">
                <img
                  src="https://res.cloudinary.com/dftacepnw/image/upload/v1781441948/edited-photo_komop5.png"
                  alt=""
                />
              </div>
              <div>
                <strong>Driver is on the way</strong>
                <p>Open Home and choose Track Order to follow the delivery.</p>
              </div>
            </div>
          )}

          {notifications.length ? (
            <div className="notification-feed">
              <div className="notification-feed-heading">
                <h2>Recent activity</h2>
                <button type="button" onClick={clearNotifications}>Clear all</button>
              </div>
              {notifications.map((item) => (
                <article className={`notification-item notification-item-${item.type}`} key={item.id}>
                  <span className="notification-item-mark" aria-hidden="true">
                    {item.type === "error" ? "!" : "✓"}
                  </span>
                  <div>
                    <h3>{item.title}</h3>
                    <p>{item.message}</p>
                    <time dateTime={item.createdAt}>
                      {new Date(item.createdAt).toLocaleString()}
                    </time>
                  </div>
                </article>
              ))}
            </div>
          ) : !activeMessage ? (
            <p className="notification-empty">You're all caught up. Updates about your orders and account will appear here.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default NotificationsPage;
