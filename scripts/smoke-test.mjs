
const BASE = process.env.BASE_URL || "http://localhost:3001";
const EMAIL = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const PASSWORD = process.env.SMOKE_ADMIN_PASSWORD;

let failures = 0;
let cookie = "";

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

const JSON_HEADERS = {
  "Content-Type": "application/json",
};

const pdfBytes = Buffer.from(
  "%PDF-1.4\n%smoke test\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"
);

async function request(path, options = {}) {
  return fetch(`${BASE}${path}`, options);
}

function ownerHeaders() {
  return {
    Cookie: cookie,
    ...JSON_HEADERS,
  };
}

async function main() {
  if (!EMAIL || !PASSWORD) {
    console.log("ADMIN_EMAIL or SMOKE_ADMIN_PASSWORD is missing.");
    process.exit(1);
  }

  console.log("\nTesting Supabase portfolio API...\n");

  // 1. Public content
  let res = await request("/api/content");
  const content = await res.json();

  check(
    "Visitors can read portfolio content",
    res.ok && Boolean(content.profile)
  );

  check(
    "Visitors only see published projects",
    res.ok &&
      Array.isArray(content.projects) &&
      content.projects.every((project) => project.published === true)
  );

  check(
    "Security headers are enabled",
    res.headers.get("x-content-type-options") === "nosniff"
  );

  // 2. Visitors cannot edit
  res = await request("/api/skillGroups", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ title: "Unauthorized test" }),
  });

  check(
    "Visitors cannot create items",
    res.status === 401,
    `got ${res.status}`
  );

  res = await request("/api/profile", {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(content.profile),
  });

  check(
    "Visitors cannot edit profile",
    res.status === 401,
    `got ${res.status}`
  );

  // 3. Incorrect login
  res = await request("/api/auth/login", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      email: EMAIL,
      password: "definitely-wrong-password",
    }),
  });

  check(
    "Incorrect password is rejected",
    res.status === 401,
    `got ${res.status}`
  );

  // 4. Correct Supabase login
  res = await request("/api/auth/login", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      email: EMAIL,
      password: PASSWORD,
    }),
  });

  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") || ""];

  cookie = setCookies
    .map((value) => value.split(";")[0])
    .filter(Boolean)
    .join("; ");

  check(
    "Admin can sign in using Supabase Auth",
    res.ok && cookie.includes("session=") && cookie.includes("refresh=")
  );

  if (!res.ok || !cookie) {
    console.log("\nAdmin login failed. Remaining owner tests skipped.");
    process.exit(1);
  }

  // 5. Session check
  res = await request("/api/auth/me", {
    headers: { Cookie: cookie },
  });

  const currentUser = await res.json();

  check(
    "Admin session is recognised",
    res.ok && currentUser.user?.email === EMAIL
  );

  // 6. Create, edit and delete a skill group
  res = await request("/api/skillGroups", {
    method: "POST",
    headers: ownerHeaders(),
    body: JSON.stringify({
      title: "Smoke Test Group",
      items: "Java, React, SQL",
    }),
  });

  const createdGroup = (await res.json()).item;

  check(
    "Admin can create a skill group",
    res.status === 201 && Boolean(createdGroup?.id)
  );

  if (createdGroup?.id) {
    res = await request(`/api/skillGroups/${createdGroup.id}`, {
      method: "PUT",
      headers: ownerHeaders(),
      body: JSON.stringify({
        title: "Smoke Test Updated",
      }),
    });

    const updatedGroup = await res.json();

    check(
      "Admin can update a skill group",
      res.ok && updatedGroup.item?.title === "Smoke Test Updated"
    );

    res = await request(`/api/skillGroups/${createdGroup.id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });

    check(
      "Admin can delete a skill group",
      res.ok
    );
  }

  // 7. Update profile and restore original data
  res = await request("/api/profile", {
    method: "PUT",
    headers: ownerHeaders(),
    body: JSON.stringify({
      ...content.profile,
      tagline: "Temporary smoke test tagline",
    }),
  });

  check(
    "Admin can update profile",
    res.ok
  );

  if (res.ok) {
    res = await request("/api/profile", {
      method: "PUT",
      headers: ownerHeaders(),
      body: JSON.stringify(content.profile),
    });

    check(
      "Original profile data is restored",
      res.ok
    );
  }

  // 8. Hidden project visibility
  res = await request("/api/projects", {
    method: "POST",
    headers: ownerHeaders(),
    body: JSON.stringify({
      title: "Hidden Smoke Test Project",
      published: false,
    }),
  });

  const hiddenProject = (await res.json()).item;

  check(
    "Admin can create a hidden project",
    res.status === 201 && Boolean(hiddenProject?.id)
  );

  if (hiddenProject?.id) {
    const visitorResponse = await request("/api/content");
    const visitorContent = await visitorResponse.json();

    const ownerResponse = await request("/api/content", {
      headers: { Cookie: cookie },
    });
    const ownerContent = await ownerResponse.json();

    check(
      "Hidden project is invisible to visitors",
      !visitorContent.projects.some(
        (project) => project.id === hiddenProject.id
      )
    );

    check(
      "Hidden project is visible to admin",
      ownerContent.projects.some(
        (project) =>
          project.id === hiddenProject.id &&
          project.published === false
      )
    );

    res = await request(`/api/projects/${hiddenProject.id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });

    check(
      "Admin can delete hidden project",
      res.ok
    );
  }

  // 9. Upload validation
  res = await request("/api/uploads/resume", {
    method: "PUT",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/pdf",
    },
    body: Buffer.from("This is not a real PDF"),
  });

  check(
    "Invalid PDF uploads are rejected",
    res.status === 415,
    `got ${res.status}`
  );

  res = await request("/api/uploads/photo", {
    method: "PUT",
    headers: {
      Cookie: cookie,
      "Content-Type": "image/png",
    },
    body: pdfBytes,
  });

  check(
    "PDF files cannot be uploaded as photos",
    res.status === 415,
    `got ${res.status}`
  );

  res = await request("/api/uploads/resume", {
    method: "PUT",
    headers: {
      "Content-Type": "application/pdf",
    },
    body: pdfBytes,
  });

  check(
    "Visitors cannot upload files",
    res.status === 401,
    `got ${res.status}`
  );

  // 10. Visitor contact message with required phone number
  res = await request("/api/messages", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      name: "Smoke Tester",
      email: "tester@example.com",
      phone: "+919999999999",
      message: "Hello from the Supabase smoke test.",
    }),
  });

  check(
    "Visitors can submit messages with phone numbers",
    res.status === 201,
    `got ${res.status}`
  );

  // 11. Inbox access
  res = await request("/api/messages");

  check(
    "Visitors cannot read the inbox",
    res.status === 401,
    `got ${res.status}`
  );

  res = await request("/api/messages", {
    headers: { Cookie: cookie },
  });

  const inboxData = await res.json();
  const testMessage = inboxData.messages?.find(
    (message) => message.name === "Smoke Tester"
  );

  check(
    "Admin can read the inbox",
    res.ok && Boolean(testMessage)
  );

  check(
    "Visitor phone number is saved",
    testMessage?.phone === "+919999999999"
  );

  // Clean up the test message
  if (testMessage?.id) {
    res = await request(`/api/messages/${testMessage.id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });

    check(
      "Test message can be deleted",
      res.ok
    );
  }

  // 12. Unknown API routes
  res = await request("/api/nothing-here");

  let unknownRoute = {};
  try {
    unknownRoute = await res.json();
  } catch {
    // Invalid response will fail the check.
  }

  check(
    "Unknown API routes return JSON 404",
    res.status === 404 && Boolean(unknownRoute.error)
  );

  // 13. Logout
  res = await request("/api/auth/logout", {
    method: "POST",
    headers: ownerHeaders(),
    body: "{}",
  });

  check(
    "Admin can log out",
    res.ok
  );

  res = await request("/api/auth/me", {
    headers: { Cookie: cookie },
  });

  const loggedOutUser = await res.json();

  check(
    "Session is cleared after logout",
    res.ok && loggedOutUser.user === null
  );

  console.log(
    failures
      ? `\n${failures} check(s) failed.`
      : "\nAll checks passed!"
  );

  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error("Smoke test could not run:", error.message);
  process.exit(1);
});
