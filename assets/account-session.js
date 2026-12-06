/* Share verified Auth state with the existing public-page account links. */
import { initAuth } from "./js/api/auth.js";
import { initDatasetNavigation } from "./js/ui/navigation.js";
import { initScientistRegistration } from "./js/ui/scientist-registration.js";
initDatasetNavigation();
initScientistRegistration();
initAuth().catch(() => {}); // The cabinet displays connection errors and a retry.
