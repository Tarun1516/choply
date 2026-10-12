// Shopping tab root (F4.2 mobile surface). The screen body lives at
// `app/shopping/index.tsx` so deep links (`/shopping`) and the tab (`/(tabs)`)
// render the same UI. Importing the component (not router.replace) keeps the
// tab bar mounted.
import ShoppingListScreen from '../shopping/index';

export default ShoppingListScreen;
