import app from "../server/app.js";

export default function handler(req, res) {
  const url = new URL(req.url, "http://localhost");
  const path = url.searchParams.get("path") || "";

  url.searchParams.delete("path");
  req.url = `/api/${path}${url.search}`;

  return app(req, res);
}
