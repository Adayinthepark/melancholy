import { Toaster as Sonner, type ToasterProps } from "sonner";

export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="system"
      position="bottom-right"
      toastOptions={{
        className:
          "bg-[var(--surface)] text-[var(--ink)] border border-[var(--rule)] shadow-sm text-[13px]",
      }}
      {...props}
    />
  );
}
