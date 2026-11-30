#include <iostream>
#include <string>

struct RawStack {
  long long* buf = nullptr;
  int sz = 0;
  int cap = 0;

  ~RawStack() {
    delete[] buf;
  }

  void push(long long x) {
    if (sz == cap) {
      int nextCap = cap == 0 ? 8 : cap * 2;
      long long* nextBuf = new long long[nextCap];
      for (int i = 0; i < sz; ++i) nextBuf[i] = buf[i];
      delete[] buf;
      buf = nextBuf;
      cap = nextCap;
    }
    buf[sz++] = x;
  }

  void pop() {
    if (sz > 0) --sz;
  }

  long long findMin() const {
    long long best = buf[0];
    for (int i = 1; i < sz; ++i) {
      if (buf[i] < best) best = buf[i];
    }
    return best;
  }
};

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  int q;
  if (!(std::cin >> q)) return 0;
  RawStack st;
  std::string op;
  for (int i = 0; i < q; ++i) {
    std::cin >> op;
    if (op == "PUSH") {
      long long x;
      std::cin >> x;
      st.push(x);
    } else if (op == "POP") {
      st.pop();
    } else if (op == "MIN") {
      if (st.sz == 0) {
        std::cout << "EMPTY\n";
      } else {
        std::cout << st.findMin() << '\n';
      }
    }
  }
  return 0;
}
