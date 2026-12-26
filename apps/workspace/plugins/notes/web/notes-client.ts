import { createClient } from "@tome/spine/client";

const guestClient = createClient();
export async function notesClient(guest: boolean) {
	return guest ? guestClient : import("@/lib/http-client");
}
