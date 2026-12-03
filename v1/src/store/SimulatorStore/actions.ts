import { defineStore } from "pinia";
import { useState } from "./state";

let messageIdCounter = 0;

export const useActions = defineStore("simulatorStore.actions", () => {
  const state = useState();

  function showTitle(): void {}

  function showMessage(message: string, type: "error" | "success", duration?: number) {
    const id = ++messageIdCounter;
    if (type === "error") {
      state.errorMessages.push({ id, message, type: "error" });
    } else {
      state.successMessages.push({ id, message, type: "success" });
    }

    const timeout = duration ?? (type === "error" ? 1500 : 2500);
    setTimeout(() => {
      if (type === "error") {
        const idx = state.errorMessages.findIndex((e) => e.id === id);
        if (idx >= 0) state.errorMessages.splice(idx, 1);
      } else {
        const idx = state.successMessages.findIndex((e) => e.id === id);
        if (idx >= 0) state.successMessages.splice(idx, 1);
      }
    }, timeout);
  }

  // Note you are free to define as many internal functions as you want.
  // You only expose the functions that you want.
  return {
    showTitle,
    showMessage,
  };
});
