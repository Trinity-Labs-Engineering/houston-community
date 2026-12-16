import { createContext, useContext } from 'react';

export const FootswitchHintsContext = createContext({ enabled: true, alwaysOn: false, useLaunchpadColors: true });

export function useFootswitchHints() {
  return useContext(FootswitchHintsContext);
}
