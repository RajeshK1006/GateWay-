import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import { SIGN_IN_PATH, SIGN_UP_PATH } from "@/lib/auth/routes";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to the LLM Gateway dashboard.",
};

function SignInFallback() {
  return (
    <div aria-hidden="true" className="h-[420px] w-full">
      <span role="status" className="sr-only">
        Loading sign in
      </span>
    </div>
  );
}

export default function SignInPage() {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-4 py-12 sm:px-6 sm:py-16 lg:px-8"
    >
      <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 sm:p-8">
        <Suspense fallback={<SignInFallback />}>
          <SignIn
            path={SIGN_IN_PATH}
            routing="path"
            signUpUrl={SIGN_UP_PATH}
            fallbackRedirectUrl="/dashboard"
            signUpFallbackRedirectUrl="/dashboard"
          />
        </Suspense>
      </div>
    </main>
  );
}
