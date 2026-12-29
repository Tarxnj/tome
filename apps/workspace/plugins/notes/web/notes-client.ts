import { createClient } from "@tome/kit/client";

const guestClient = createClient();
export async function notesClient(guest: boolean) {
	return guest ? guestClient : import("@/lib/http-client");
}
