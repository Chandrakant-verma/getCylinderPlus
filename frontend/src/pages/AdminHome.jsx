import React, { useContext, useState } from "react";
import axios from "axios";
import { AdminDataContext } from "../contexts/AdminContext";
import "./AdminHome.css";
import { Link } from "react-router-dom";
import { NotificationContext } from "../contexts/notificationContext";

const AdminHome = () => {
  const { admin } = useContext(AdminDataContext);
  const { notify } = useContext(NotificationContext);

  const [branchName, setBranchName] = useState("");
  const [branchAddress, setBranchAddress] = useState("");
  const [contactNumber, setContactNumber] = useState("");

  const [suggestions, setSuggestions] = useState([]);

  const [newPrice, setNewPrice] = useState();
  const [activeSection, setActiveSection] = useState(null);

  const fetchSuggestions = async (value) => {
    setBranchAddress(value);

    if (!value) {
      setSuggestions([]);
      return;
    }

    try {
      const response = await axios.get(
        `${import.meta.env.VITE_BASE_URL}/maps/get-suggestions?input=${encodeURIComponent(value)}`,
        {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );

      console.log(response.data);

      setSuggestions(response.data || []);
    } catch (err) {
      console.log(err);
    }
  };

  const updatePrice = async () => {
    try {
      const response = await axios.get(
        `${import.meta.env.VITE_BASE_URL}/admins/setPrice?price=${encodeURIComponent(newPrice)}`,
        {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );

      // console.log(response.data);
      setNewPrice("");
      notify("Price updated", "The cylinder price was updated successfully.");
    } catch (err) {
      console.log(err.response?.data || err.message);
      notify("Price not updated", err.response?.data?.message || "We couldn't update the cylinder price.", "error");
    }
  };

  const createBranch = async (e) => {
    e.preventDefault();

    try {
      await axios.post(
        `${import.meta.env.VITE_BASE_URL}/admins/branches`,
        {
          branchName,
          branchAddress,
          contactNumber,
        },
        {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );

      notify("Branch created", "The new branch was added successfully.");

      setBranchName("");
      setBranchAddress("");
      setContactNumber("");
      setSuggestions([]);
    } catch (err) {
      console.log(err);
      notify("Branch not created", err.response?.data?.message || "We couldn't create the branch.", "error");
    }
  };

  return (
    <div className="admin-home-container">
      <div className="admin-overlay"></div>

      <div className="admin-content">
        <header className="admin-header">
          <div>
            <p className="admin-eyebrow">ADMINISTRATION</p>
            <h1>
              Welcome, {admin?.name?.firstName} {admin?.name?.lastName}
            </h1>
            <p className="admin-subtitle">
              Manage your branches, people, orders and pricing from one place.
            </p>
          </div>
        </header>

        <section className="admin-workspace" aria-labelledby="admin-tools-title">
          <div className="admin-section-heading">
            <div>
              <p className="admin-eyebrow">WORKSPACE</p>
              <h2 id="admin-tools-title">Admin tools</h2>
            </div>
            <p>Choose an area to get started.</p>
          </div>

          <div className="admin-main-buttons">
            <button
              className={`admin-main-btn ${activeSection === "insights" ? "is-active" : ""}`}
              aria-expanded={activeSection === "insights"}
              onClick={() =>
                setActiveSection(activeSection === "insights" ? null : "insights")
              }
            >
              <span className="admin-tool-number">01</span>
              <span className="admin-tool-copy">
                <strong>Dashboard insights</strong>
                <small>People, orders and reports</small>
              </span>
              <span className="admin-tool-arrow" aria-hidden="true">Open</span>
            </button>

            <button
              className={`admin-main-btn ${activeSection === "price" ? "is-active" : ""}`}
              aria-expanded={activeSection === "price"}
              onClick={() =>
                setActiveSection(activeSection === "price" ? null : "price")
              }
            >
              <span className="admin-tool-number">02</span>
              <span className="admin-tool-copy">
                <strong>Cylinder pricing</strong>
                <small>Update the current price</small>
              </span>
              <span className="admin-tool-arrow" aria-hidden="true">Open</span>
            </button>

            <button
              className={`admin-main-btn ${activeSection === "branch" ? "is-active" : ""}`}
              aria-expanded={activeSection === "branch"}
              onClick={() =>
                setActiveSection(activeSection === "branch" ? null : "branch")
              }
            >
              <span className="admin-tool-number">03</span>
              <span className="admin-tool-copy">
                <strong>Branch management</strong>
                <small>Add a new service location</small>
              </span>
              <span className="admin-tool-arrow" aria-hidden="true">Open</span>
            </button>
          </div>
        </section>

        {activeSection && (
          <section className="admin-panel" aria-live="polite">
            {activeSection === "insights" && (
              <div className="admin-actions-card">
                <div className="admin-panel-heading">
                  <div>
                    <p className="admin-eyebrow">OVERVIEW</p>
                    <h2>Dashboard insights</h2>
                  </div>
                  <p>Open a section to review and manage your operation.</p>
                </div>
                <Link to="/admins/usersList" className="dashboard-link">
                  <span className="dashboard-link-index">01</span>
                  <span>Users</span><span aria-hidden="true">&gt;</span>
                </Link>
                <Link to="/admins/captainsList" className="dashboard-link">
                  <span className="dashboard-link-index">02</span>
                  <span>Captains</span><span aria-hidden="true">&gt;</span>
                </Link>
                <Link to="/admins/ordersList" className="dashboard-link">
                  <span className="dashboard-link-index">03</span>
                  <span>Orders</span><span aria-hidden="true">&gt;</span>
                </Link>
                <Link to="/admins/analyze" className="dashboard-link">
                  <span className="dashboard-link-index">04</span>
                  <span>Analyze data</span><span aria-hidden="true">&gt;</span>
                </Link>
              </div>
            )}

            {activeSection === "price" && (
              <div className="admin-price-card">
                <div className="admin-panel-heading">
                  <div>
                    <p className="admin-eyebrow">PRICING</p>
                    <h2>Change cylinder price</h2>
                  </div>
                  <p>Set the price used for new cylinder orders.</p>
                </div>

                <label className="admin-field">
                  New price
                  <input
                    type="number"
                    min="0"
                    placeholder="Enter amount"
                    value={newPrice ?? ""}
                    onChange={(e) => setNewPrice(e.target.value)}
                  />
                </label>

                <button onClick={updatePrice} disabled={!newPrice}>
                  Update price
                </button>
              </div>
            )}

            {activeSection === "branch" && (
              <form className="branch-form" onSubmit={createBranch}>
                <div className="admin-panel-heading">
                  <div>
                    <p className="admin-eyebrow">LOCATIONS</p>
                    <h2>Add a new branch</h2>
                  </div>
                  <p>Enter the details for this service location.</p>
                </div>

                <label className="admin-field">
                  Branch name
                  <input
                    type="text"
                    placeholder="e.g. Central branch"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    required
                  />
                </label>

                <label className="admin-field">
                  Branch address
                  <div className="autocomplete-wrapper">
                    <input
                      type="text"
                      placeholder="Start typing an address"
                      value={branchAddress}
                      onChange={(e) => fetchSuggestions(e.target.value)}
                      required
                    />

                    {suggestions.length > 0 && (
                      <div className="suggestions-box">
                        {suggestions.map((item, index) => (
                          <div
                            key={index}
                            className="suggestion-item"
                            onClick={() => {
                              setBranchAddress(item);
                              setSuggestions([]);
                            }}
                          >
                            {item}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </label>

                <label className="admin-field">
                  Contact number
                  <input
                    type="text"
                    placeholder="Enter contact number"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    required
                  />
                </label>

                <button type="submit" className="create-branch-btn">
                  Create branch
                </button>
              </form>
            )}
          </section>
        )}
      </div>
    </div>
  );
};

export default AdminHome;
