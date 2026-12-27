import { expect, it } from "vite-plus/test";
import { readAppKeys } from "./appKeys";

it("reads both halves of an app's sign-in from one paste or file", () => {
  const google = { client_id: "1-a.apps.googleusercontent.com", client_secret: "GOCSPX-b_c" };
  const keys = { id: google.client_id, secret: google.client_secret };
  expect(readAppKeys(JSON.stringify({ installed: { ...google, project_id: "x" } }))).toEqual(keys);
  expect(readAppKeys("Client key: awk1\nClient secret: s3cret")).toEqual({
    id: "awk1",
    secret: "s3cret",
  });
  expect(readAppKeys("awk1 s3cret")).toEqual({ id: "awk1", secret: "s3cret" });
  expect(readAppKeys("awk1")).toBeNull();
  expect(readAppKeys("not a client at all")).toBeNull();
});
