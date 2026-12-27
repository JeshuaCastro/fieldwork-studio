import { useNavigate } from "@tanstack/react-router";

/** The store page, or one site and page being edited in it, at a section if one is given. */
export function useOpenStore() {
  const navigate = useNavigate();
  return (site?: string | null, page?: string | null, section?: string) =>
    void navigate({
      to: "/store",
      search: {
        ...(site ? { site } : {}),
        ...(site && page ? { page } : {}),
        ...(section ? { section } : {}),
      },
    });
}
