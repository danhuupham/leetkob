#include <iostream>
#include <string>

// Manual dynamic array stack instead of std::stack, std::vector, or std::min_element.
struct ArrayMinStack {
  long long* minData = nullptr;
  int sz = 0;
  int cap = 0;

  ~ArrayMinStack() {
    delete[] minData;
  }

  void ensureCap() {
    if (sz < cap) return;
    int nextCap = cap == 0 ? 8 : cap * 2;
    long long* nextArr = new long long[nextCap];
    for (int i = 0; i < sz; ++i) nextArr[i] = minData[i];
    delete[] minData;
    minData = nextArr;
    cap = nextCap;
  }

  void push(long long x) {
    ensureCap();
    long long m = sz == 0 ? x : (x < minData[sz - 1] ? x : minData[sz - 1]);
    minData[sz++] = m;
  }

  void pop() {
    if (sz > 0) --sz;
  }

  bool isEmpty() const {
    return sz == 0;
  }

  long long currentMin() const {
    return minData[sz - 1];
  }
};

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  int q;
  if (!(std::cin >> q)) return 0;
  ArrayMinStack st;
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
      if (st.isEmpty()) {
        std::cout << "EMPTY\n";
      } else {
        std::cout << st.currentMin() << '\n';
      }
    }
  }
  return 0;
}
