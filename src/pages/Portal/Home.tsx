import React, { useState, useEffect, useRef } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import ResourceLibrary from "./ResourceLibrary";
import CoffeeCharts from "./CoffeeCharts";
import PlaceOrder from "./PlaceOrder";
import Portal from "./Portal"; // (si quieres que "home" siga usando el dashboard overview)
import Dashboard from "./AdminSection/Admin";
import InventoryManager from "./AdminSection/InventoryManager";
import Developer from "./Developer";
import OriginTrips from "./OriginTrips";

import Header from "../../components/HeaderControls";
import Footer from "../../components/Footer";
import SampleForm from "../../components/SampleForm";

import { useAuth } from "../../contexts/AuthContext";

// Icons
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import {
  faBoxesStacked,
  faCartShopping,
  faChartLine,
  faFolderOpen,
  faPlane,
  faGaugeHigh,
  faScrewdriverWrench,
  faUser,
  faWarehouse,
  faCode,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import PortalSidebar from "../../components/PortalSidebar";
import MyOrders from "./Orders";
import Profile from '../../components/Profile';

type MenuItem = {
  icon: IconDefinition;
  id: string;
  title: string;
  description: string;
  mode: "tab" | "route";
  to?: string;
};

const PortalHome: React.FC = () => {
  const { userRoles } = useAuth();

  const [activeTab, setActiveTab] = useState<string>(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    return tab === "my-orders" || tab === "origin-trips" ? tab : "home";
  });
  const isAdmin = userRoles.includes('admin') || userRoles.includes('owner');
  const isDeveloper = userRoles.includes('developer');
  const [showSampleModal, setShowSampleModal] = useState(false);
  const [sampleSubmitting, setSampleSubmitting] = useState(false);
  const sampleDialogRef = useRef<HTMLDivElement>(null);
  const sampleTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showSampleModal) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sampleDialogRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      sampleTriggerRef.current?.focus();
    };
  }, [showSampleModal]);

  const closeSampleModal = () => {
    if (sampleSubmitting) return;
    setShowSampleModal(false);
  };

  const handleSampleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSampleModal();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(sampleDialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]'
    ) ?? []).filter((element) => element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first) {
      event.preventDefault();
      sampleDialogRef.current?.focus();
    } else if ((event.shiftKey && (document.activeElement === first || !focusable.includes(document.activeElement as HTMLElement))) || (!event.shiftKey && (document.activeElement === last || !focusable.includes(document.activeElement as HTMLElement)))) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };


  // eventos externos
  useEffect(() => {
    const handler = () => setActiveTab("place-order");
    window.addEventListener("openPlaceOrder", handler);
    return () => window.removeEventListener("openPlaceOrder", handler);
  }, []);

  useEffect(() => {
    const handler = () => setActiveTab("coffee-charts");
    window.addEventListener("openCoffeeCharts", handler);
    return () => window.removeEventListener("openCoffeeCharts", handler);
  }, []);

  const menuItems: MenuItem[] = [
    // ✅ HOME (tab)
    {
      icon: faGaugeHigh,
      id: "home",
      title: "My dashboard",
      description: "Overview, seasonality & updates.",
      mode: "tab",
    },
    { icon: faChartLine, id: "coffee-charts", title: "Prices & availability", description: "See stock and place an order.", mode: "tab" },
    { icon: faFolderOpen, id: "resource-library", title: "Farm information", description: "Photos, videos and farm resources.", mode: "tab" },
    { icon: faPlane, id: "origin-trips", title: "Origin Trips", description: "Upcoming departures and past trips.", mode: "tab" },
    { icon: faCartShopping, id: "place-order", title: "Order now", description: "Place your order — we reply in 24h.", mode: "tab" },

    { icon: faUser, id: "my-account", title: "My account", description: "Personal information.", mode: "tab" },

    { icon: faBoxesStacked, id: "my-orders", title: "My Orders", description: "See all your orders.", mode: "tab" },

    ...(isAdmin
      ? [
          { icon: faWarehouse, id: "inventory", title: "Inventory", description: "Manage stock, varieties and invoices.", mode: "tab" as const },
          { icon: faScrewdriverWrench, id: "admin", title: "Admin", description: "Manage users and contracts.", mode: "tab" as const },
        ]
      : []),
    ...(isDeveloper ? [{ icon: faCode, id: 'developer', title: 'Developer', description: 'Portal owners.', mode: 'tab' as const }] : []),
  ];

  const handleSidebarClick = (item: MenuItem) => {
    setActiveTab(item.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };



  const renderCenter = () => {
    switch (activeTab) {
      case "home":
        return <Portal setActiveTab={setActiveTab} />;
      case "resource-library":
        return <ResourceLibrary setActiveTab={setActiveTab} />;
      case "origin-trips":
        return <OriginTrips />;
      case "coffee-charts":
        return <CoffeeCharts />;
      case "place-order":
        return <PlaceOrder />;
      case "my-orders":
        return <MyOrders />;
      case "my-account":
        return <Profile />;
      case "inventory":
        return isAdmin ? <InventoryManager /> : null;
      case "admin":
        return isAdmin ? <Dashboard /> : null;
      case 'developer':
        return isDeveloper ? <Developer /> : null;
      default:
        return <Portal setActiveTab={setActiveTab} />;
    }
  };



  return (
    <div className="w-full">
      <Header />

      <nav className="mt-20 hidden w-full justify-center space-x-6 h-4 border-b bg-[#c9d3c0] lg:flex"/>

      <div className=" w-full flex flex-col lg:flex-row">
        {/* ✅ Sidebar SIEMPRE visible en desktop */}
        <PortalSidebar
          items={menuItems}
          activeId={activeTab}
          onItemClick={handleSidebarClick}
        />


        {/* Center content */}
        <main className="min-w-0 flex-1 bg-[#f6faf7] overflow-x-hidden">
          

          <div className="min-w-0 max-w-full mb-[80px] overflow-x-hidden">{renderCenter()}</div>
        </main>
      </div>

      {/* Botón samples + modal */}
      <button
        ref={sampleTriggerRef}
        type="button"
        onClick={() => setShowSampleModal(true)}
        className="
          fixed bottom-4 right-4 z-40 flex items-center gap-2 px-4 py-3
          rounded-full bg-[#044421] text-white shadow-lg hover:bg-[#06603a]
          focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#044421]
          text-sm sm:text-base
        "
      >
        <span className="text-lg">📦</span>
        <span className="font-semibold hidden sm:inline">Request samples</span>
        <span className="font-semibold sm:hidden">Samples</span>
      </button>

      {showSampleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div ref={sampleDialogRef} role="dialog" aria-modal="true" aria-labelledby="sample-dialog-title" tabIndex={-1} onKeyDown={handleSampleDialogKeyDown} className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl outline-none">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
              <h3 id="sample-dialog-title" className="min-w-0 text-base font-semibold text-[#174B3D]">Coffee samples</h3>
              <button
                type="button"
                onClick={closeSampleModal}
                disabled={sampleSubmitting}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#174B3D] disabled:cursor-wait disabled:opacity-40"
                aria-label="Close"
                title={sampleSubmitting ? "Please wait while your request is sent" : "Close"}
              >
                <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
              <SampleForm onClose={closeSampleModal} onSubmittingChange={setSampleSubmitting} />
            </div>
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
};

export default PortalHome;
