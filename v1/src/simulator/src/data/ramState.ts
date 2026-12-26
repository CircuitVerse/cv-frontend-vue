type RamState = {
  x: number;
  y: number;
  bitWidth: number;
  addressWidth: number;
  data: unknown[];
};

type ScopeWithRam = {
  RAM: Array<{
    x: number;
    y: number;
    bitWidth: number;
    addressWidth: number;
    data: unknown[];
  }>;
};

export function captureRamState(scope: ScopeWithRam): RamState[] {
  return scope.RAM.map((ram) => ({
    x: ram.x,
    y: ram.y,
    bitWidth: ram.bitWidth,
    addressWidth: ram.addressWidth,
    data: ram.data.slice(),
  }));
}

export function restoreRamState(
  scope: ScopeWithRam,
  savedState: RamState[]
): void {
  const unmatchedState = savedState.map((state, index) => ({ state, index }));

  scope.RAM.forEach((ram, index) => {
    const hasSameConfiguration = (state: RamState) =>
      state.bitWidth === ram.bitWidth && state.addressWidth === ram.addressWidth;
    let matchIndex = unmatchedState.findIndex(
      ({ state }) =>
        state.x === ram.x && state.y === ram.y && hasSameConfiguration(state)
    );

    if (matchIndex < 0) {
      matchIndex = unmatchedState.findIndex(
        ({ state, index: stateIndex }) =>
          stateIndex === index && hasSameConfiguration(state)
      );
    }

    if (matchIndex < 0) return;

    const [{ state }] = unmatchedState.splice(matchIndex, 1);
    ram.data = state.data.slice();
  });
}
