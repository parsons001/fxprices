"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "../ui/button.js";
import ConfirmDialog from "./confirm-dialog.js";

export default function StartProviderUpdate() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function startUpdate() {
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/admin/provider-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const result = await response.json();
      if (!response.ok) {
        const failed = result.runs?.filter((run) => run.error) ?? [];
        if (failed.length) {
          router.refresh();
          throw new Error(
            `Could not start ${failed.map((run) => run.provider).join(", ")}. Other providers may have started.`,
          );
        }
        throw new Error(result.error || "The update could not be started.");
      }
      setOpen(false);
      router.refresh();
    } catch (actionError) {
      setError(
        `${actionError?.message || "The update could not be confirmed."} Check the runs before starting another update.`,
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        Start update
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Start provider update"
        description="Start a new update for all providers?"
        onConfirm={startUpdate}
        confirmLabel="Start update"
        pendingLabel="Starting…"
        destructive={false}
        pending={pending}
        error={error}
      />
    </>
  );
}
