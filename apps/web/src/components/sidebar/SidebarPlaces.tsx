import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Count, PlaceMark } from "../FieldworkDetails";
import styles from "../fieldwork.module.css";
import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useCompany } from "../studio/company";
import { accountsNeedingSignIn, needsOf } from "../studio/needs";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import { isPlacePage, isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";

/** The places in the app. Recent chats follow below them. */
export function SidebarPlaces() {
  const gt = useGT();
  const navigate = useNavigate();
  const toChat = useNavigateToMainApp();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const pathname = useLocation({ select: (location) => location.pathname });
  const environmentId = usePrimaryEnvironmentId();
  const { data: overview } = useEnvironmentQuery(
    environmentId ? serverEnvironment.studioOverview({ environmentId, input: {} }) : null,
  );
  const { data } = useCompany(environmentId, overview);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const waiting = data ? needsOf(data, now).length + accountsNeedingSignIn(data).length : 0;
  const places = [
    {
      id: "home",
      name: gt`Today`,
      active: pathname.startsWith("/home"),
      open: () => navigate({ to: "/home" }),
    },
    {
      id: "chats",
      name: gt`Chats`,
      active: !isPlacePage(pathname) && !isSidebarUtilityPage(pathname),
      open: () => toChat(),
    },
    {
      id: "studio",
      name: gt`Studio`,
      active: pathname.startsWith("/studio"),
      open: () => navigate({ to: "/studio" }),
    },
    {
      id: "store",
      name: gt`Store`,
      active: pathname.startsWith("/store"),
      open: () => navigate({ to: "/store" }),
    },
  ] as const;
  return (
    <nav aria-label={gt`Places`} className={styles.places}>
      <SidebarMenu>
        {places.map(({ id, name, active, open }) => (
          <SidebarMenuItem key={id}>
            <SidebarMenuButton
              isActive={active}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                void open();
              }}
            >
              <PlaceMark place={id} />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {id === "home" && waiting ? (
                <span aria-label={gt`${{ count: waiting }} need you`}>
                  <Count>{waiting}</Count>
                </span>
              ) : null}
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </nav>
  );
}
