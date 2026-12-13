const authDestinations = ["/home", "/profile", "/search", "/settings"] as const;

type AuthDestination = (typeof authDestinations)[number];

export function getAuthDestination(returnTo?: string): AuthDestination {
  return authDestinations.includes(returnTo as AuthDestination) ? (returnTo as AuthDestination) : "/home";
}
