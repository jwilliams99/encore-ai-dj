// "Pick a DJ": tapping a DJ's name plays them, as their "Hear" button does
// (owner direction, 29 December 2026). Tapping the name of the DJ you are
// hearing stops them, as "Stop playing" does.
export const pickAction = ({ picked, hearing }) => (picked === hearing ? 'stop' : 'hear')
