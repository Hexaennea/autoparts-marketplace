import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { RouterProvider } from "./lib/router";
import { restoreTheme } from "./lib/theme";
import { AuthProvider, CartProvider, ConfigProvider, ToastProvider, VehicleProvider } from "./state/app";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/store.css";
import { PushBridge } from "./ui/notifications";
import { ExitConfirm } from "./ui/exitConfirm";
import "./styles/portal.css";
import { stackTablesOnPhones } from "./ui/stackTables";
import "./styles/motion.css";
import "./styles/partsheet.css";
import "./styles/i18n.css";
import "./styles/refresh.css";
import { initLanguage } from "./i18n";

restoreTheme();
stackTablesOnPhones();
// The saved language (if any) is loaded before the first render, so the page never flashes English.
const root = document.getElementById("root");
if (root) {
  void initLanguage().then(() => {
    createRoot(root).render(
      <StrictMode>
        <RouterProvider>
          <ConfigProvider>
            <ToastProvider>
              <AuthProvider>
                <VehicleProvider>
                  <CartProvider>
                    <PushBridge />
                    <ExitConfirm />
                    <App />
                  </CartProvider>
                </VehicleProvider>
              </AuthProvider>
            </ToastProvider>
          </ConfigProvider>
        </RouterProvider>
      </StrictMode>,
    );
  });
}
