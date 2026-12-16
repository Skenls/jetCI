FROM busybox:1.37 AS test
WORKDIR /www
COPY README.md plan.md console-plan.md index.html ./
RUN chmod 755 /www && chmod 644 README.md plan.md console-plan.md index.html && grep -q '^# jetCI' README.md && grep -q '^## 20\.' plan.md && grep -q 'README.md' index.html

FROM busybox:1.37
COPY --from=test /www /www
USER 65534:65534
HEALTHCHECK --interval=5s --timeout=2s --retries=3 CMD wget -qO- http://127.0.0.1:8080/ | grep -q jetCI
CMD ["httpd", "-f", "-p", "8080", "-h", "/www"]
