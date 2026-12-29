
import { defineStore } from "pinia";
import { useState } from "./state";

export const useActions = defineStore("simulatorStore.actions", () => {
  const state = useState();

  function showTitle(): void {}

  function showMessage(message: string, type: "error" | "success") {
   if (type === "error") {
  if (state.errorMessages.includes(message)) {
    return;
  }

  state.errorMessages.push(message);
  return;
}

    state.successMessages.push(message);

    setTimeout(() => {
      state.successMessages.shift();
    }, 2500);
  }

  function dismissError(index: number) {
    state.errorMessages.splice(index, 1);
  }

  return {
    showTitle,
    showMessage,
    dismissError,
  };
});
