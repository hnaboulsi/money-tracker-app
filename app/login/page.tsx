import { signIn, signOut, signInGoogle } from "@/app/actions";
import { googleEnabled } from "@/lib/auth";
import { Form } from "@/components/form";

export default async function Login({ searchParams }: PageProps<"/login">) {
  const google = await googleEnabled();
  const {
    next = "/",
    denied,
    error,
  } = (await searchParams) as { next?: string; denied?: string; error?: string };
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Money</h1>
      {denied && (
        <form action={signOut} className="flex flex-col gap-2">
          <p role="alert" className="text-rose-400">
            This account is not allowed.
          </p>
          <button className="btn">Sign out</button>
        </form>
      )}
      {error === "google" && (
        <p role="alert" className="text-sm text-rose-400">
          Google sign-in was cancelled or failed. Try again.
        </p>
      )}
      {google ? (
        <Form action={signInGoogle}>
          <input type="hidden" name="next" value={next} />
          <button className="btn btn-primary w-full">Continue with Google</button>
        </Form>
      ) : (
        <Form action={signIn} className="flex flex-col gap-2">
          <input type="hidden" name="next" value={next} />
          <input
            name="email"
            type="email"
            required
            autoComplete="username"
            aria-label="Email"
            placeholder="Email"
            className="input"
          />
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            aria-label="Password"
            placeholder="Password"
            className="input"
          />
          <button className="btn btn-primary">Sign in</button>
        </Form>
      )}
    </main>
  );
}
