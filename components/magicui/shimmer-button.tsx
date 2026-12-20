import { forwardRef, type ButtonHTMLAttributes } from "react";

type ShimmerButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

export const ShimmerButton = forwardRef<HTMLButtonElement, ShimmerButtonProps>(
  function ShimmerButton({ children, className = "", ...props }, ref) {
    return <button
      {...props}
      ref={ref}
      className={`magic-shimmer-button ${className}`.trim()}
    >
      <span className="magic-shimmer-glint" aria-hidden="true" />
      <span className="magic-shimmer-content">{children}</span>
    </button>;
  }
);
